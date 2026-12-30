import {
  isSameVersion,
  type LinkedVideo,
  type VideoLink,
  type VideoVersion,
} from '../../../modules/video-intake/src/library-contract';
import { storedClip, type Catalog, type CatalogDb } from './catalog';
import { forgetEnding } from './endings-schema';
import { ordered, readVersion } from './link-version';
import { isNear, isSameFilm, matchVideos, withinFrame, type LostVideo } from './match-links';
import { isUndated } from './review-session';
import { linkedBytes, readClip, readMedia, validTimestamp, type Clip, type LinkState } from './types';

/** What the phone said about a link. What it could not say changes nothing, so that has no place here. */
export type LinkNews = { id: string; link: VideoLink } & (
  | { state: 'here'; version: VideoVersion }
  | { state: 'gone' | 'access' }
);
export type LinkRow = { id: string; link: VideoLink; state: LinkState; version: VideoVersion | null };
type StoredLink = Omit<LinkRow, 'version'> & { version: string | null; copy: string | null };

export type SavedLink = {
  /** The attempt or the video in review that holds this link. */
  id: string;
  /** It was in the library already. */
  isRepeat: boolean;
  /** One that was out of reach plays again. */
  isBack?: true;
};

const columns = 'id,link,state,version,copy';
const inLibrary = 'SELECT id FROM clips UNION ALL SELECT id FROM review';
const exclusion = "'exclude:'||";

const mediaOf = ({ durationMs, width, height }: VideoVersion) =>
  readMedia({ durationMs: Math.round(durationMs), width, height, bytes: linkedBytes });

/**
 * One name for a video that has two addresses. A video saved from this app has the one of Android's media list,
 * and the phone's picker gives another one with the same number later.
 */
export function videoKey(link: VideoLink): string {
  const [, number] =
    /^content:\/\/media\/(?:(?:picker|picker_get_content)\/0\/com\.android\.providers\.media\.photopicker|[^/]+\/video)\/media\/(\d+)$/.exec(
      link,
    ) ?? [];
  return number ? 'media:' + number : link;
}

export async function linkRows(db: CatalogDb, ids?: readonly string[]): Promise<LinkRow[]> {
  const rows = await db.getAllAsync<StoredLink>(
    `SELECT ${columns} FROM sources WHERE link IS NOT NULL
     ${ids ? 'AND id IN (SELECT value FROM json_each(?))' : ''} ORDER BY rowid`,
    ids ? [JSON.stringify(ids)] : [],
  );
  return rows.map(({ id, link, state, version }) => ({ id, link, state, version: readVersion(version) }));
}

/** Which of these links an attempt or a video in review still holds. */
export async function usedLinks(db: CatalogDb, links: readonly VideoLink[]): Promise<ReadonlySet<VideoLink>> {
  const rows = await db.getAllAsync<{ link: VideoLink }>(
    'SELECT link FROM sources WHERE link IN (SELECT value FROM json_each(?))',
    [JSON.stringify(links)],
  );
  return new Set(rows.map(({ link }) => link));
}

/** Find a lost slow-motion video by its Photos listing, even if the archive plays it at normal speed. */
const listedDuration = `COALESCE(
  (SELECT json_extract(COALESCE(copyVersion,version),'$.durationMs') FROM sources WHERE id=clips.id),
  json_extract(payload,'$.durationMs'))`;

/** What tells one video from another, for the rows in review and in the library that `where` picks. */
const films = (db: CatalogDb, where: string, duration = "json_extract(payload,'$.durationMs')") =>
  db.getAllAsync<LostVideo>(
    `SELECT id,filmedMs,durationMs,width,height FROM review WHERE ${where}
     UNION ALL SELECT id,CASE WHEN ${isUndated} THEN NULL ELSE filmed END,${duration},
       json_extract(payload,'$.width'),json_extract(payload,'$.height') FROM clips WHERE ${where}`,
    [],
  );

/** The ones that this phone can't open, with what tells which video each of them was. */
export const lostVideos = (db: CatalogDb) =>
  films(db, "state='ready' AND id IN (SELECT id FROM sources WHERE state<>'here')", listedDuration);

/** Files of ours. One that is missing is no reason to keep the same video out. */
const copiedVideos = (db: CatalogDb) => films(db, "state IN ('ready','remote') AND id NOT IN (SELECT id FROM sources)");

/** The video plays from the climber's photos already, so a copy of it is one too many. */
export async function linkedAs(db: CatalogDb, video: Omit<LostVideo, 'id'>): Promise<string | null> {
  const linked = await films(db, "state='ready' AND id IN (SELECT id FROM sources WHERE state='here')");
  return linked.find((one) => isSameFilm(one, video))?.id ?? null;
}

/** Which of ours the videos with an unknown address are, by that address. */
async function matchLost(
  db: CatalogDb,
  videos: readonly LinkedVideo[],
  known: ReadonlyMap<string, { id: string }>,
  isSearch: boolean,
) {
  const unknown = videos.filter(({ link }) => !known.has(videoKey(link)));
  if (!unknown.length) {
    return new Map<string, string>();
  }
  // One that is picked at its own address comes back that way.
  const picked = new Set(videos.map(({ link }) => known.get(videoKey(link))?.id));
  const lost = (await lostVideos(db)).filter(({ id }) => !picked.has(id));
  const ids = matchVideos(unknown, lost, isSearch);
  return new Map(unknown.flatMap(({ link }, index) => (ids[index] ? [[videoKey(link), ids[index]] as const] : [])));
}

/** Its video is not a file of ours, also when the phone has no address for it yet. */
export const isLinked = async (db: CatalogDb, id: string) =>
  (await db.getFirstAsync('SELECT 1 FROM sources WHERE id=?', [id])) !== null;

/**
 * Inside a transaction. The rows are complete from the start: without a file there is nothing to recover, and
 * recovery drops an unfinished row that has none. Without `newId` only links of ours are repaired, and nothing
 * new comes in.
 */
export async function saveLinks(
  catalog: Catalog,
  videos: readonly LinkedVideo[],
  newId: (() => string) | null,
): Promise<(SavedLink | null)[]> {
  const { db } = catalog;
  const known = new Map((await linkRows(db)).map(({ id, link, state }) => [videoKey(link), { id, link, state }]));
  const added: Record<string, unknown>[] = [];
  const seenAgain: (LinkNews & { isMoved: boolean })[] = [];
  const matches = await matchLost(db, videos, known, newId === null);
  const isAllKnown = videos.every(({ link }) => known.has(videoKey(link)));
  const copied = newId && !isAllKnown ? await copiedVideos(db) : [];
  const addedAt = Date.now();
  const saved = videos.map(({ link, takenMs, version }): SavedLink | null => {
    const before = known.get(videoKey(link));
    if (before) {
      // Picking it again is how one that was out of reach comes back, also when it only has a new address.
      const isMoved = before.link !== link && before.state !== 'here';
      // At the address that stays, the phone may measure it a little differently. That is no edit.
      if (isMoved || before.link === link) {
        seenAgain.push({ id: before.id, link, state: 'here', version, isMoved });
      }
      return { id: before.id, isRepeat: true, ...(before.state === 'here' ? {} : { isBack: true }) };
    }
    const lost = matches.get(videoKey(link));
    if (lost) {
      // Another phone, or picked again after it was deleted here. The same video, so it is no new one.
      known.set(videoKey(link), { id: lost, link, state: 'here' });
      seenAgain.push({ id: lost, link, state: 'here', version, isMoved: true });
      return { id: lost, isRepeat: true, isBack: true };
    }
    if (!newId) {
      return null;
    }
    const filmedMs = takenMs === null ? null : Math.round(takenMs);
    const copy = copied.find((one) => isSameFilm(one, { ...version, filmedMs }));
    if (copy) {
      return { id: copy.id, isRepeat: true };
    }
    let media: ReturnType<typeof mediaOf>;
    try {
      media = mediaOf(version);
    } catch {
      // Nothing that plays. The others still come in.
      return null;
    }
    const id = newId();
    known.set(videoKey(link), { id, link, state: 'here' });
    added.push({
      ...media,
      id,
      addedAt,
      link,
      filmedMs: validTimestamp(filmedMs) ? filmedMs : null,
      version: JSON.stringify(ordered(version)),
    });
    return { id, isRepeat: false };
  });
  if (added.length) {
    const rows = JSON.stringify(added);
    const read = (names: string) =>
      names
        .split(',')
        .map((name) => `json_extract(value,'$.${name}')`)
        .join(',');
    const media = 'id,filmedMs,addedAt,durationMs,width,height,bytes';
    await db.runAsync(`INSERT INTO review(${media},state) SELECT ${read(media)},'ready' FROM json_each(?)`, [rows]);
    await db.runAsync(
      `INSERT INTO sources(id,link,version,state) SELECT ${read('id,link,version')},'here' FROM json_each(?)`,
      [rows],
    );
    // Photos is the backup of a linked video. This also stops an app from before links from uploading one.
    await db.runAsync(
      `INSERT OR REPLACE INTO preferences SELECT ${exclusion}json_extract(value,'$.id'),'yes' FROM json_each(?)`,
      [rows],
    );
  }
  for (const { id, link, isMoved } of seenAgain) {
    if (isMoved) {
      await replaceLink(db, id, link);
    }
  }
  await applyNews(catalog, seenAgain);
  return saved;
}

export const canStore = (version: VideoVersion) => {
  try {
    return !!mediaOf(version);
  } catch {
    return false;
  }
};

const isNews = (before: LinkRow, now: LinkNews) =>
  // The address of another phone says nothing about this one until it leads somewhere.
  !(before.state === 'unmatched' && now.state !== 'here') &&
  (before.state !== now.state ||
    (now.state === 'here' &&
      canStore(now.version) &&
      JSON.stringify(before.version) !== JSON.stringify(ordered(now.version))));

/** The ones with something to store, so a look at 300 videos that stayed the same writes nothing. */
export const newsOnly = (rows: readonly LinkRow[], news: readonly LinkNews[]) => {
  const before = new Map(rows.map((row) => [row.id, row]));
  return news.filter((now) => {
    const row = before.get(now.id);
    return row !== undefined && isNews(row, now);
  });
};

/** Inside a transaction. Never removes anything: `gone` can pass. */
export async function applyNews(catalog: Catalog, news: readonly LinkNews[]) {
  const { db } = catalog;
  for (const now of news) {
    const row = await db.getFirstAsync<StoredLink>(`SELECT ${columns} FROM sources WHERE id=?`, [now.id]);
    // It can have been picked again since the phone was asked.
    if (row?.link !== now.link) {
      continue;
    }
    await db.runAsync('UPDATE sources SET state=? WHERE id=?', [now.state, now.id]);
    if (now.state !== 'here') {
      continue;
    }
    const before = readVersion(row.version);
    const { version } = now;
    if (before && !isSameVersion(before, version)) {
      // A copy in Boardsesh stays as it was made, and so do its trim and its picture.
      if (row.copy === null) {
        const isSame = row.state !== 'here' && isNear(before, version);
        if (
          !(isSame && (await measureAgain(catalog, now.id, version, before))) &&
          !(await followEdit(catalog, now.id, version))
        ) {
          // Its row keeps the old version, so nothing else tells that the video changed.
          await forgetEnding(db, now.id);
          continue;
        }
        await renewStill(db, now.id);
      }
    }
    await db.runAsync('UPDATE sources SET version=? WHERE id=?', [JSON.stringify(ordered(version)), now.id]);
  }
}

/**
 * Inside a transaction. The climber pointed at the video of this one attempt, so when it was filmed doesn't matter,
 * and no other attempt changes. One that looks different only takes its place with `evenDifferent`.
 */
export async function repairLink(
  catalog: Catalog,
  id: string,
  video: LinkedVideo,
  evenDifferent: boolean,
): Promise<'done' | 'taken' | 'different'> {
  const { db } = catalog;
  const { link, takenMs, version } = video;
  const holder = (await linkRows(db)).find((row) => videoKey(row.link) === videoKey(link));
  if (holder && holder.id !== id) {
    return 'taken';
  }
  const row = await db.getFirstAsync<{ version: string | null; state: LinkState }>(
    'SELECT version,state FROM sources WHERE id=?',
    [id],
  );
  if (!row) {
    throw new Error('Not linked');
  }
  const before = readVersion(row.version);
  const isDifferent = holder?.link !== link && !(before && isNear(before, version));
  if (isDifferent && !evenDifferent) {
    return 'different';
  }
  if (validTimestamp(takenMs)) {
    // Only where we had none. One that was exported again has a new time, and the attempt stays on its own day.
    await db.runAsync('UPDATE review SET filmedMs=? WHERE id=? AND filmedMs IS NULL', [Math.round(takenMs), id]);
  }
  if (isDifferent) {
    await takeOther(catalog, id, video);
    return 'done';
  }
  if (holder?.link !== link) {
    await replaceLink(db, id, link);
  }
  await applyNews(catalog, [{ id, link, state: 'here', version }]);
  return 'done';
}

/** A still from the old address can never stand in for the replacement, even offline. */
const replaceLink = (db: CatalogDb, id: string, link: VideoLink) =>
  db.runAsync('UPDATE sources SET link=?,sharedId=NULL,still=NULL,stillOf=NULL WHERE id=?', [link, id]);

/** Inside a transaction. For an attempt or a video in review: the climber chose a different video for it. */
async function takeOther(catalog: Catalog, id: string, { link, version }: LinkedVideo) {
  const { db } = catalog;
  if (!(await followEdit(catalog, id, version))) {
    throw new Error('Nothing that plays');
  }
  await replaceLink(db, id, link);
  await db.runAsync("UPDATE sources SET state='here',version=? WHERE id=?", [JSON.stringify(ordered(version)), id]);
}

/** A rounding change to the slow timeline tells us nothing about the normal-speed movie. */
export function sameSlowMotion(playbackMs: number, listed: VideoVersion, now: VideoVersion) {
  return (
    playbackMs < listed.durationMs &&
    !withinFrame(playbackMs, listed.durationMs) &&
    withinFrame(listed.durationMs, now.durationMs) &&
    listed.editedAtMs === now.editedAtMs &&
    isSameVersion({ ...listed, durationMs: now.durationMs }, now)
  );
}

/**
 * The same video, a frame longer or shorter than another phone measured it, so our cut stays. False when so little
 * would be left of it that it has to start over.
 */
export async function measureAgain(
  catalog: Catalog,
  id: string,
  version: VideoVersion,
  listed?: VideoVersion,
): Promise<boolean> {
  if (!canStore(version)) {
    return false;
  }
  const media = mediaOf(version);
  const { durationMs, width, height } = media;
  const row = await catalog.find(id);
  if (!row) {
    await catalog.db.runAsync('UPDATE review SET durationMs=?,width=?,height=? WHERE id=?', [
      durationMs,
      width,
      height,
      id,
    ]);
    return true;
  }
  const before = storedClip(row);
  if (listed && before.durationMs < listed.durationMs && !withinFrame(before.durationMs, listed.durationMs)) {
    // A different edit must go through followEdit and be checked again before posting.
    return sameSlowMotion(before.durationMs, listed, version);
  }
  const endMs = before.endMs === before.durationMs ? durationMs : Math.min(before.endMs, durationMs);
  let clip: Clip;
  try {
    clip = readClip({ ...before, ...media, endMs, coverMs: Math.min(before.coverMs, endMs) });
  } catch {
    return false;
  }
  await catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  return true;
}

/** The old picture stays until there is a new one. */
export const renewStill = (db: CatalogDb, id: string) => db.runAsync("UPDATE sources SET stillOf='' WHERE id=?", [id]);

/** Another length or another picture, so where our cut began and ended says nothing about this one. */
export async function followEdit(catalog: Catalog, id: string, version: VideoVersion): Promise<boolean> {
  if (!canStore(version)) {
    return false;
  }
  const media = mediaOf(version);
  const { durationMs, width, height } = media;
  const row = await catalog.find(id);
  if (row) {
    let clip: Clip;
    try {
      const uncut = { startMs: 0, endMs: durationMs, coverMs: 0, crop: undefined, isResetByEdit: true };
      clip = readClip({ ...storedClip(row), ...media, ...uncut });
    } catch {
      // One damaged row must not keep the news from the others.
      return false;
    }
    await catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  } else {
    await catalog.db.runAsync('UPDATE review SET durationMs=?,width=?,height=? WHERE id=?', [
      durationMs,
      width,
      height,
      id,
    ]);
  }
  return true;
}

/**
 * What an app from before links did to them: it looked for a file and called them missing. Whether one of them
 * can be opened is up to its link, also when its copy got lost.
 */
export async function healLinks(db: CatalogDb) {
  for (const table of ['clips', 'review']) {
    await db.runAsync(`UPDATE ${table} SET state='ready' WHERE state='missing' AND id IN (SELECT id FROM sources)`, []);
  }
}

/** Left behind by an app from before links, which only knows about the attempt itself. */
export async function looseSources(db: CatalogDb): Promise<string[]> {
  const rows = await db.getAllAsync<{ id: string }>(`SELECT id FROM sources WHERE id NOT IN (${inLibrary})`, []);
  return rows.map(({ id }) => id);
}

export async function dropSource(db: CatalogDb, id: string): Promise<{ link: VideoLink | null; still: string | null }> {
  const row = await db.getFirstAsync<{ link: VideoLink | null; still: string | null }>(
    'SELECT link,still FROM sources WHERE id=?',
    [id],
  );
  if (!row) {
    return { link: null, still: null };
  }
  await db.runAsync(`DELETE FROM preferences WHERE key=${exclusion}?`, [id]);
  await db.runAsync('DELETE FROM sources WHERE id=?', [id]);
  return row;
}
