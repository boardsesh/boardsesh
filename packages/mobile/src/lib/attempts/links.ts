import { randomUUID } from 'expo-crypto';
import {
  VideoLibraryError,
  videoLibrary,
  type LinkedVideo,
  type LinkLook,
  type NoLinkReason,
  type VideoLink,
  type VideoOpening,
} from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import { withoutLostCopy } from './copies';
import {
  applyNews,
  dropSource,
  linkRows,
  looseSources,
  newsOnly,
  saveLinks,
  usedLinks,
  type LinkNews,
  type LinkRow,
  type SavedLink,
} from './link-rows';
import { isSameVideo } from './link-version';
import { Stills } from './stills';
import type { Attempt } from './types';

/** So that one question to the phone never takes long. */
const atOnce = 100;

/** `null`: the phone gave a link and could not say what is behind it. */
export type TakenLink = { index: number } & ({ saved: SavedLink | null } | { reason: NoLinkReason });

function newsOf({ id, link }: LinkRow, look: LinkLook | undefined): LinkNews[] {
  switch (look?.state) {
    case 'here':
      return [{ id, link, state: 'here', version: look.video.version }];
    case 'gone':
    case 'access':
      return [{ id, link, state: look.state }];
    default:
      return [];
  }
}

/**
 * The videos of an archive that stay in the phone's own library. Whatever the phone has to do for them happens
 * outside the archive's queue, so a slow library never holds up the rest.
 */
export class Links {
  readonly stills: Stills;
  private readonly openings = new Set<VideoOpening>();
  /**
   * Android keeps a list of who holds which link, and a link is on it before the archive knows about it. One
   * change to that list at a time, so the sweep never gives back a link that is on its way in.
   */
  private arranging: Promise<unknown> = Promise.resolve();
  private waking: Promise<void> | null = null;
  /** Links whose attempt was removed, on their way back to the phone. */
  private readonly dropped = new Set<VideoLink>();
  private saves = 0;

  constructor(private readonly archive: Archive) {
    this.stills = new Stills(archive);
  }

  private arrange<Result>(task: () => Promise<Result>): Promise<Result> {
    const answer = this.arranging.then(task);
    this.arranging = answer.catch(() => {});
    return answer;
  }

  /** Links the videos of a pick that is still open. All of them in one save, in the order of the pick. */
  take(job: string): Promise<TakenLink[]> {
    const { archive } = this;
    return this.arrange(async () => {
      archive.assertCurrent();
      if (!videoLibrary) {
        throw new Error('No library to link to');
      }
      const picked = await videoLibrary.link(job, archive.key);
      const videos = picked.flatMap((one) => ('video' in one ? [one] : []));
      let saved: (SavedLink | null)[];
      try {
        saved = await this.save(videos.map(({ video }) => video));
      } finally {
        // Whatever was not saved, or was here already under another address, is not ours to hold.
        void this.arrange(() => this.giveBackLoose()).catch(() => {});
      }
      const byIndex = new Map(videos.map(({ index }, at) => [index, saved[at]]));
      return picked.map((one) =>
        'reason' in one
          ? { index: one.index, reason: one.reason }
          : { index: one.index, saved: byIndex.get(one.index) ?? null },
      );
    });
  }

  /** Links that the phone gave in another way: the climber's selection in its prompt, or in Apple's own screen. */
  add(videos: readonly LinkedVideo[]) {
    return this.arrange(() => this.save(videos));
  }

  private async save(videos: readonly LinkedVideo[]) {
    if (!videos.length) {
      return [];
    }
    const { archive } = this;
    this.saves += 1;
    const saved = await archive.run(() =>
      archive.transaction(() => saveLinks(archive.catalog, videos, () => randomUUID().toLowerCase())),
    );
    notifyArchive();
    void this.settle();
    return saved;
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
  }

  /** At the start and whenever the app comes back: the climber can have been in their photos in between. */
  wake(): Promise<void> {
    this.waking ??= (async () => {
      // One of them failing says nothing about the others.
      await this.tidy().catch(() => {});
      await this.look().catch(() => {});
    })().finally(() => {
      this.waking = null;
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
    for (let from = 0; from < rows.length; from += atOnce) {
      const asked = rows.slice(from, from + atOnce);
      const looks = await videoLibrary.look(asked.map(({ link }) => link));
      news.push(...asked.flatMap((row, index) => newsOf(row, looks[index])));
    }
    if (saves !== this.saves) {
      // The climber picked videos meanwhile, so what the phone said about them before that is old.
      return this.look(ids);
    }
    const fresh = newsOnly(rows, news);
    if (fresh.length) {
      await archive.run(() => archive.transaction(() => applyNews(archive.catalog, fresh)));
      notifyArchive();
    }
    return new Set(news.map(({ id }) => id));
  }

  /** The attempt the way it is now, after asking the phone about its video. One it can't tell about stays the same. */
  async latest(id: string): Promise<Attempt | undefined> {
    await this.look([id]).catch(() => {});
    return this.known(id);
  }

  private known(id: string) {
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
  async isSame({ id, link, version }: Pick<Attempt, 'id' | 'link' | 'version'>): Promise<boolean> {
    if (!link) {
      return true;
    }
    const now = await this.certain(id);
    return now !== undefined && isSameVideo(version, now.version);
  }

  /** Which of these are within reach, without asking the phone. */
  async within(ids: readonly string[]): Promise<ReadonlySet<string>> {
    const rows = await this.archive.run(() => linkRows(this.archive.catalog.db, ids));
    return new Set(rows.flatMap(({ id, state }) => (state === 'here' ? [id] : [])));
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
      await this.stills.sweep();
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
  track(opening: VideoOpening): VideoOpening {
    this.openings.add(opening);
    return {
      ...opening,
      release: () => {
        this.openings.delete(opening);
        opening.release();
      },
    };
  }

  close() {
    this.openings.forEach((opening) => opening.release());
    this.openings.clear();
  }
}
