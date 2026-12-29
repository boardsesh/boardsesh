import { randomUUID } from 'expo-crypto';
import {
  VideoLibraryError,
  videoLibrary,
  type LinkedVideo,
  type LinkLook,
  type NoLinkReason,
  type PickedLink,
  type VideoLink,
  type VideoOpening,
} from '../../../modules/video-intake/src/library';
import { isSameVersion } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import { postLinks } from './post-links';
import { withoutLostCopy } from './copies';
import {
  applyNews,
  canStore,
  dropSource,
  linkRows,
  looseSources,
  newsOnly,
  repairLink,
  saveLinks,
  usedLinks,
  videoKey,
  type LinkNews,
  type LinkRow,
  type SavedLink,
} from './link-rows';
import { LinkList } from './link-list';
import { ordered, sameLinkedSource, type LinkedSource } from './link-version';
import { Stills } from './stills';
import { forgetReadings } from './stored-endings';
import type { Attempt } from './types';

/** So that one question to the phone never takes long. */
const atOnce = 100;

/** `null`: the phone gave a link and could not say what is behind it. */
export type TakenLink = { index: number } & ({ saved: SavedLink | null } | { reason: NoLinkReason });

/**
 * What became of one video that was picked for an attempt. `different`: it doesn't look like the video it had.
 * `taken`: another attempt has it. Otherwise why the phone gives no link.
 */
export type Repaired = 'done' | 'different' | 'taken' | 'nothing' | NoLinkReason;

function newsOf({ id, link }: LinkRow, look: LinkLook | undefined): LinkNews[] {
  switch (look?.state) {
    case 'here':
      return canStore(look.video.version) ? [{ id, link, state: 'here', version: look.video.version }] : [];
    case 'gone':
    case 'access':
      return [{ id, link, state: look.state }];
    default:
      return [];
  }
}

/** The version of an edit that has no place in the archive, as text. Its row keeps the version from before it. */
function unstorableEdit({ version }: LinkRow, look: LinkLook | undefined): string | null {
  if (look?.state !== 'here' || !version) {
    return null;
  }
  const now = look.video.version;
  return canStore(now) || isSameVersion(version, now) ? null : JSON.stringify(ordered(now));
}

/**
 * The videos of an archive that stay in the phone's own library. Whatever the phone has to do for them happens
 * outside the archive's queue, so a slow library never holds up the rest.
 */
export class Links {
  readonly stills: Stills;
  readonly list: LinkList;
  /** With the id of the video. */
  private readonly openings = new Map<VideoOpening, string>();
  /**
   * Android keeps a list of who holds which link, and a link is on it before the archive knows about it. One
   * change to that list at a time, so the sweep never gives back a link that is on its way in.
   */
  private arranging: Promise<unknown> = Promise.resolve();
  private waking: Promise<void> | null = null;
  /** Links whose attempt was removed, on their way back to the phone. */
  private readonly dropped = new Set<VideoLink>();
  private saves = 0;
  /** The unstorable edits whose readings were dropped, by video, so looking again writes nothing. */
  private readonly droppedFor = new Map<string, string>();

  constructor(private readonly archive: Archive) {
    this.stills = new Stills(archive);
    this.list = new LinkList(archive);
  }

  arrange<Result>(task: () => Promise<Result>): Promise<Result> {
    const answer = this.arranging.then(task);
    this.arranging = answer.catch(() => {});
    return answer;
  }

  /** What the phone gives for a pick that is still open. Whatever `use` does not save goes back to the phone. */
  private withPick<Result>(job: string, use: (picked: PickedLink[]) => Promise<Result>): Promise<Result> {
    const { archive } = this;
    return this.arrange(async () => {
      archive.assertCurrent();
      if (!videoLibrary) {
        throw new Error('No library to link to');
      }
      const picked = await videoLibrary.link(job, archive.key);
      try {
        return await use(picked);
      } finally {
        // Not saved, or here already under another address, so not ours to hold.
        void this.arrange(() => this.giveBackLoose()).catch(() => {});
      }
    });
  }

  /**
   * Links the videos of a pick that is still open. All of them in one save, in the order of the pick. With
   * `onlyKnown` it repairs the links of videos that were here before, and nothing new comes in.
   */
  take(job: string, { onlyKnown = false } = {}): Promise<TakenLink[]> {
    return this.withPick(job, async (picked) => {
      const videos = picked.flatMap((one) => ('video' in one ? [one] : []));
      const saved = await this.save(
        videos.map(({ video }) => video),
        onlyKnown,
      );
      const byIndex = new Map(videos.map(({ index }, at) => [index, saved[at]]));
      return picked.map((one) =>
        'reason' in one
          ? { index: one.index, reason: one.reason }
          : { index: one.index, saved: byIndex.get(one.index) ?? null },
      );
    });
  }

  /** Links that the phone gave in another way: the climber's selection in its prompt, or in Apple's own screen. */
  add(videos: readonly LinkedVideo[], { onlyKnown = false } = {}) {
    return this.arrange(() => this.save(videos, onlyKnown));
  }

  /**
   * The video that was picked for this one attempt. One that looks different only takes its place with
   * `evenDifferent`, because our cut starts over then.
   */
  repair(id: string, job: string, { evenDifferent = false } = {}): Promise<Repaired> {
    const { archive } = this;
    return this.withPick(job, async ([one]) => {
      if (!one) {
        return 'nothing';
      }
      if ('reason' in one) {
        return one.reason;
      }
      const { video } = one;
      this.saves += 1;
      const repaired = await archive.run(() =>
        archive.transaction(() => repairLink(archive.catalog, id, video, evenDifferent)),
      );
      if (repaired === 'done') {
        notifyArchive();
        void this.settle();
      }
      return repaired;
    });
  }

  private async save(videos: readonly LinkedVideo[], onlyKnown: boolean) {
    if (!videos.length) {
      return [];
    }
    const { archive } = this;
    this.saves += 1;
    const saved = await archive.run(() =>
      archive.transaction(() =>
        saveLinks(archive.catalog, videos, onlyKnown ? null : () => randomUUID().toLowerCase()),
      ),
    );
    notifyArchive();
    void this.settle();
    return saved;
  }

  /** Videos that were filmed here are links now. */
  added() {
    void this.settle();
  }

  /** What can wait until the videos are on screen. */
  private async settle() {
    if (!this.archive.current()) {
      return;
    }
    try {
      await this.stills.fill();
      await this.nameShared();
    } catch {
      // The next start, or the next time the app comes back, does the rest.
    }
    // Neither pictures nor shared ids refresh a screen, and the list has both.
    this.list.changed();
  }

  /** At the start and whenever the app comes back: the climber can have been in their photos in between. */
  wake(): Promise<void> {
    this.waking ??= (async () => {
      // One of them failing says nothing about the others.
      await this.tidy().catch(() => {});
      await this.look().catch(() => {});
      await this.matchShared().catch(() => {});
    })().finally(() => {
      this.waking = null;
      // A formerly unreadable video can be available with exactly the same metadata.
      // Give any deferred post another try even when look() had no changes to report.
      if (this.archive.current() && postLinks.of(this.archive.owner).length) {
        notifyArchive();
      }
      // Pictures can take minutes when the videos are in iCloud, and the next look can't wait for that.
      void this.settle();
    });
    return this.waking;
  }

  /**
   * Asks the phone about these links, or about all of them. One save and one refresh, and none without news.
   * Answers which ones the phone could say something about.
   */
  async look(ids?: readonly string[]): Promise<ReadonlySet<string>> {
    const { archive } = this;
    if (!videoLibrary) {
      return new Set();
    }
    const rows = await archive.run(() => linkRows(archive.catalog.db, ids));
    const { saves } = this;
    const news: LinkNews[] = [];
    const edits = new Map<string, string | null>();
    for (let from = 0; from < rows.length; from += atOnce) {
      const asked = rows.slice(from, from + atOnce);
      const looks = await videoLibrary.look(asked.map(({ link }) => link));
      news.push(...asked.flatMap((row, index) => newsOf(row, looks[index])));
      asked.forEach((row, index) => edits.set(row.id, unstorableEdit(row, looks[index])));
    }
    if (saves !== this.saves) {
      // The climber picked videos meanwhile, so what the phone said about them before that is old.
      return this.look(ids);
    }
    const fresh = newsOnly(rows, news);
    if (fresh.length) {
      await archive.run(() => archive.transaction(() => applyNews(archive.catalog, fresh)));
    }
    const isForgotten = await this.forgetEdited(edits, news);
    if (fresh.length || isForgotten) {
      notifyArchive();
    }
    return new Set(news.map(({ id }) => id));
  }

  /** What a check found is about the video from before the edit. Answers whether a review could be showing it. */
  private async forgetEdited(edits: ReadonlyMap<string, string | null>, news: readonly LinkNews[]) {
    // A version that can be stored starts over: the same edit after it counts again.
    news.forEach(({ id, state }) => state === 'here' && this.droppedFor.delete(id));
    const edited = [...edits].flatMap(([id, edit]) =>
      edit !== null && this.droppedFor.get(id) !== edit ? [[id, edit] as const] : [],
    );
    if (!edited.length) {
      return false;
    }
    const forgotten = await forgetReadings(
      this.archive,
      edited.map(([id]) => id),
    );
    if (forgotten) {
      edited.forEach(([id, edit]) => this.droppedFor.set(id, edit));
    }
    return forgotten?.isShown ?? false;
  }

  /** The attempt the way it is now, after asking the phone about its video. One it can't tell about stays the same. */
  async latest(id: string): Promise<Attempt | undefined> {
    await this.look([id]).catch(() => {});
    return this.known(id);
  }

  /** The attempt the way it is stored, without asking the phone. */
  known(id: string): Promise<Attempt | undefined> {
    const { archive } = this;
    return archive.run(async () => {
      const [now] = await archive.catalog.byIds([id]);
      return now && withoutLostCopy(archive, now);
    });
  }

  /**
   * The same, for whoever is about to post or trim it. It fails when the phone can't say, because the video may be
   * another one by now. Only a copy in Boardsesh can't have changed.
   */
  async certain(id: string): Promise<Attempt | undefined> {
    const seen = await this.look([id]).catch(() => new Set<string>());
    const now = await this.known(id);
    if (now && !now.isKept && !seen.has(id)) {
      throw new VideoLibraryError('unreadable');
    }
    return now;
  }

  /** Whether this is still the video that the climber saw. One that was deleted since did not change. */
  async isSame(before: Pick<Attempt, 'id' | 'link'> & LinkedSource): Promise<boolean> {
    if (!before.link) {
      return true;
    }
    const now = await this.certain(before.id);
    return now !== undefined && sameLinkedSource(before, now);
  }

  /** Which of these are within reach, without asking the phone. */
  async within(ids: readonly string[]): Promise<ReadonlySet<string>> {
    const rows = await this.archive.run(() => linkRows(this.archive.catalog.db, ids));
    return new Set(rows.flatMap(({ id, state }) => (state === 'here' ? [id] : [])));
  }

  /** Videos from another phone that this one knows by the id iCloud Photos gave them. Without a pick or a question. */
  private async matchShared() {
    const { archive } = this;
    if (!videoLibrary) {
      return;
    }
    const rows = await archive.run(() =>
      archive.catalog.db.getAllAsync<{ id: string; sharedId: string }>(
        "SELECT id,sharedId FROM sources WHERE state='unmatched' AND sharedId IS NOT NULL ORDER BY rowid",
        [],
      ),
    );
    const links = rows.length ? await videoLibrary.fromSharedIds(rows.map(({ sharedId }) => sharedId)) : null;
    const found = rows.flatMap(({ id }, index) => {
      const link = links?.[index];
      return link ? [{ id, link }] : [];
    });
    if (!found.length) {
      return;
    }
    await archive.run(async () => {
      const { db } = archive.catalog;
      const taken = new Set((await linkRows(db)).map(({ link }) => videoKey(link)));
      const free = found.filter(({ link }) => !taken.has(videoKey(link)));
      await db.runAsync(
        `UPDATE sources SET link=json_extract(value,'$.link') FROM json_each(?)
         WHERE sources.id=json_extract(value,'$.id') AND state='unmatched'`,
        [JSON.stringify(free)],
      );
    });
    await this.look(found.map(({ id }) => id));
  }

  /** How many came along from another phone and still have to be found on this one. */
  async countUnmatched(): Promise<number> {
    const { archive } = this;
    const row = await archive.run(() =>
      archive.catalog.db.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) AS count FROM sources WHERE state='unmatched'",
        [],
      ),
    );
    return row?.count ?? 0;
  }

  /** One that was filmed a moment ago has no shared id yet, so this asks again later. */
  private async nameShared() {
    const { archive } = this;
    const { db } = archive.catalog;
    if (!videoLibrary) {
      return;
    }
    const rows = await archive.run(() =>
      db.getAllAsync<{ id: string; link: VideoLink }>(
        "SELECT id,link FROM sources WHERE sharedId IS NULL AND link IS NOT NULL AND state='here' ORDER BY rowid",
        [],
      ),
    );
    if (!rows.length) {
      return;
    }
    const shared = await videoLibrary.sharedIds(rows.map(({ link }) => link));
    const named = rows.flatMap(({ id, link }, index) => {
      const sharedId = shared[index];
      return sharedId ? [{ id, link, sharedId }] : [];
    });
    if (named.length) {
      await archive.run(() =>
        db.runAsync(
          `UPDATE sources SET sharedId=json_extract(value,'$.sharedId') FROM json_each(?)
           WHERE sources.id=json_extract(value,'$.id') AND link=json_extract(value,'$.link')`,
          [JSON.stringify(named)],
        ),
      );
    }
  }

  /** On the archive's queue, together with the attempt itself. The video in the phone's library stays. */
  async drop(id: string) {
    const { link, still } = await dropSource(this.archive.catalog.db, id);
    this.stills.remove(still);
    if (link !== null) {
      if (!this.dropped.size) {
        void this.arrange(() => this.giveBackDropped()).catch(() => {});
      }
      this.dropped.add(link);
    }
  }

  /** Many are often removed at once, and Android writes its whole list again for every question. */
  private async giveBackDropped() {
    const links = await this.archive.run(async () => {
      const dropped = [...this.dropped];
      this.dropped.clear();
      return dropped;
    });
    await this.giveBackLoose(links);
  }

  private async tidy() {
    const { archive } = this;
    await archive.run(async () => {
      const { db } = archive.catalog;
      const loose = await looseSources(db);
      if (loose.length) {
        await archive.transaction(async () => {
          for (const id of loose) {
            await dropSource(db, id);
          }
        });
      }
      if (this.list.isOurs) {
        await this.stills.sweep();
      }
    });
    await this.arrange(() => this.giveBackLoose());
  }

  /** Android only lets an app keep so many links, so the ones without an attempt go back. */
  private async giveBackLoose(among?: readonly VideoLink[]) {
    const { archive } = this;
    if (!videoLibrary) {
      return;
    }
    const held = among ?? (await videoLibrary.held(archive.key));
    if (!held.length) {
      return;
    }
    const used = await archive.run(() => usedLinks(archive.catalog.db, held));
    const loose = held.filter((link) => !used.has(link));
    if (loose.length) {
      await videoLibrary.forget(archive.key, loose);
    }
  }

  /** Closes with the archive, so nobody else's screen keeps a video of this account open. */
  track(id: string, opening: VideoOpening): VideoOpening {
    this.openings.set(opening, id);
    return {
      ...opening,
      release: () => {
        this.openings.delete(opening);
        opening.release();
      },
    };
  }

  /** Somebody plays, reads or cuts it now. */
  isOpen(id: string) {
    return [...this.openings.values()].includes(id);
  }

  close() {
    this.list.close();
    this.openings.forEach((_, opening) => opening.release());
    this.openings.clear();
  }
}
