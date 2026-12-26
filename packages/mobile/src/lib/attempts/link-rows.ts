import {
  isSameVersion,
  type LinkedVideo,
  type VideoLink,
  type VideoVersion,
} from '../../../modules/video-intake/src/library-contract';
import { parseRow, type Catalog, type CatalogDb } from './catalog';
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
};

const columns = 'id,link,state,version,copy';
const inLibrary = 'SELECT id FROM clips UNION ALL SELECT id FROM review';
const exclusion = "'exclude:'||";

/** A new version of the app may have written something this one can't read. Then the next look fills it in. */
const readVersion = (stored: string | null) =>
  stored === null ? null : ordered(JSON.parse(stored) as Partial<VideoVersion>);

/** An iPhone gives the fields in another order every time, and what is stored has to compare as text. */
function ordered(version: Partial<VideoVersion>): VideoVersion | null {
  return typeof version.durationMs === 'number' &&
    typeof version.width === 'number' &&
    typeof version.height === 'number'
    ? {
        durationMs: version.durationMs,
        width: version.width,
        height: version.height,
        edited: version.edited === true,
        editedAtMs: version.editedAtMs ?? null,
        bytes: version.bytes ?? null,
      }
    : null;
}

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

/** Its video is not a file of ours, also when the phone has no address for it yet. */
export const isLinked = async (db: CatalogDb, id: string) =>
  (await db.getFirstAsync('SELECT 1 FROM sources WHERE id=?', [id])) !== null;

/**
 * Inside a transaction. The rows are complete from the start: without a file there is nothing to recover, and
 * recovery drops an unfinished row that has none.
 */
export async function saveLinks(
  catalog: Catalog,
  videos: readonly LinkedVideo[],
  newId: () => string,
): Promise<(SavedLink | null)[]> {
  const { db } = catalog;
  const known = new Map((await linkRows(db)).map(({ id, link, state }) => [videoKey(link), { id, link, state }]));
  const added: Record<string, unknown>[] = [];
  const seenAgain: (LinkNews & { isMoved: boolean })[] = [];
  const addedAt = Date.now();
  const saved = videos.map(({ link, takenMs, version }) => {
    const before = known.get(videoKey(link));
    if (before) {
      // Picking it again is how one that was out of reach comes back, also when it only has a new address.
      const isMoved = before.link !== link && before.state !== 'here';
      // At the address that stays, the phone may measure it a little differently. That is no edit.
      if (isMoved || before.link === link) {
        seenAgain.push({ id: before.id, link, state: 'here', version, isMoved });
      }
      return { id: before.id, isRepeat: true };
    }
    let media: ReturnType<typeof mediaOf>;
    try {
      media = mediaOf(version);
    } catch {
      // Nothing that plays. The others still come in.
      return null;
    }
    const id = newId();
    const filmedMs = takenMs === null ? null : Math.round(takenMs);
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
      await db.runAsync('UPDATE sources SET link=?,sharedId=NULL WHERE id=?', [link, id]);
    }
  }
  await applyNews(catalog, seenAgain);
  return saved;
}

const canStore = (version: VideoVersion) => {
  try {
    return !!mediaOf(version);
  } catch {
    return false;
  }
};

const isNews = (before: LinkRow, now: LinkNews) =>
  before.state !== now.state ||
  (now.state === 'here' &&
    canStore(now.version) &&
    JSON.stringify(before.version) !== JSON.stringify(ordered(now.version)));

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
      // A copy in Boardsesh stays as it was made.
      if (row.copy === null && !(await followEdit(catalog, now.id, version))) {
        continue;
      }
      // The old picture stays until there is a new one.
      await db.runAsync("UPDATE sources SET stillOf='' WHERE id=?", [now.id]);
    }
    await db.runAsync('UPDATE sources SET version=? WHERE id=?', [JSON.stringify(ordered(version)), now.id]);
  }
}

/** Another length or another picture, so where our cut began and ended says nothing about this one. */
async function followEdit(catalog: Catalog, id: string, version: VideoVersion): Promise<boolean> {
  if (!canStore(version)) {
    return false;
  }
  const media = mediaOf(version);
  const { durationMs, width, height } = media;
  const row = await catalog.find(id);
  if (row) {
    let clip: Clip;
    try {
      clip = readClip({ ...parseRow(row), ...media, startMs: 0, endMs: durationMs, coverMs: 0 });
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

/** What an app from before links did to them: it looked for a file and called them missing. */
export async function healLinks(db: CatalogDb) {
  for (const table of ['clips', 'review']) {
    await db.runAsync(
      `UPDATE ${table} SET state='ready' WHERE state='missing' AND id IN (SELECT id FROM sources WHERE copy IS NULL)`,
      [],
    );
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
