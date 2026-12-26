import { videoLibrary, type VideoLink } from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';
import { notifyArchive } from './changes';

const isOnKey = 'album';
const idKey = 'albumId';
/** So that one change in their photos never takes long. */
const atOnce = 100;
/** Several changes in a row are one visit to their photos. */
const quietMs = 2_000;

/**
 * An album in the climber's photos with every linked video, for as long as they want one. It only groups them, and
 * never decides what is in Boardsesh. The table `album` holds what we put in, so a video they took out themselves
 * stays out. iPhone with access to all photos only.
 */
export class Album {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly archive: Archive) {}

  private setting(key: string) {
    return this.archive.run(() => this.archive.catalog.setting(key));
  }

  private store(key: string, setting: string) {
    return this.archive.run(() =>
      this.archive.catalog.db.runAsync('INSERT OR REPLACE INTO preferences VALUES(?,?)', [key, setting]),
    );
  }

  async isOn(): Promise<boolean> {
    return (await this.setting(isOnKey)) === 'on';
  }

  private serial<Result>(task: () => Promise<Result>): Promise<Result> {
    const answer = this.last.then(task);
    this.last = answer.catch(() => {});
    return answer;
  }

  /** Goes on with the album of before, when it is still there. */
  turnOn(title: string): Promise<void> {
    return this.serial(async () => {
      const library = videoLibrary;
      if (!library) {
        throw new Error('No library');
      }
      const before = await this.setting(idKey);
      const isThere = before !== undefined && (await library.fillAlbum(before, { add: [], remove: [] }));
      if (!isThere) {
        await this.forget();
        await this.store(idKey, await library.makeAlbum(title));
      }
      await this.store(isOnKey, 'on');
      notifyArchive();
      // The switch is on, also when their photos need another moment for the videos.
      await this.fill().catch(() => {});
    });
  }

  /** The album and everything in it stays the way it is. */
  turnOff(): Promise<void> {
    return this.serial(async () => {
      await this.store(isOnKey, 'off');
      notifyArchive();
    });
  }

  private forget() {
    const { archive } = this;
    const { db } = archive.catalog;
    return archive.run(() =>
      archive.transaction(async () => {
        await db.runAsync('DELETE FROM album', []);
        await db.runAsync('DELETE FROM preferences WHERE key IN (?,?)', [idKey, isOnKey]);
      }),
    );
  }

  /** Something in the archive changed. */
  readonly changed = () => {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, quietMs);
  };

  sync(): Promise<void> {
    return this.serial(() => this.fill()).catch(() => {
      // Without full access it waits for that. Everything else is tried again on the next change.
    });
  }

  private async fill() {
    const { archive } = this;
    if (!videoLibrary || !archive.current() || !(await this.isOn())) {
      return;
    }
    const id = await this.setting(idKey);
    if (id === undefined) {
      return;
    }
    for (;;) {
      const { add, remove } = await this.changes();
      if (!(await videoLibrary.fillAlbum(id, { add, remove }))) {
        // They deleted the album, so they don't want one.
        await this.forget();
        notifyArchive();
        return;
      }
      if (!add.length && !remove.length) {
        return;
      }
      await this.remember(add, remove);
    }
  }

  private changes() {
    const { archive } = this;
    const { db } = archive.catalog;
    const links = async (query: string) =>
      (await db.getAllAsync<{ link: VideoLink }>(`${query} LIMIT ${atOnce}`, [])).map(({ link }) => link);
    return archive.run(async () => ({
      add: await links(
        "SELECT link FROM sources WHERE state='here' AND link IS NOT NULL AND link NOT IN (SELECT link FROM album)",
      ),
      remove: await links('SELECT link FROM album WHERE link NOT IN (SELECT link FROM sources WHERE link IS NOT NULL)'),
    }));
  }

  private remember(add: readonly VideoLink[], remove: readonly VideoLink[]) {
    const { archive } = this;
    const { db } = archive.catalog;
    return archive.run(() =>
      archive.transaction(async () => {
        await db.runAsync('INSERT OR IGNORE INTO album SELECT value FROM json_each(?)', [JSON.stringify(add)]);
        await db.runAsync('DELETE FROM album WHERE link IN (SELECT value FROM json_each(?))', [JSON.stringify(remove)]);
      }),
    );
  }

  close() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
