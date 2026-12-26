import { Directory, File, Paths } from 'expo-file-system';
import { videoLibrary, type VideoLink } from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';
import type { LinkState } from './types';

/** Sharp in the widest place a still has in a list, and about 40 KB. */
const edge = 480;
const sideBySide = 3;
/** The phone's own picture of the video, which it also has for one that is only in iCloud. */
const ownPicture = 'own';

type StillRow = { link: VideoLink | null; state: LinkState; still: string | null; stillOf: string | null };

/**
 * A small picture of every linked video, so a list never has to open one and a video that is gone still shows.
 * In a folder of its own: the phone's backup takes this one along, and leaves the videos of the archive out.
 */
export class Stills {
  private readonly making = new Map<string, Promise<string | null>>();

  constructor(private readonly archive: Archive) {}

  private file(name: string) {
    return new File(Paths.document, 'attempt-index', this.archive.key, name);
  }

  private row(id: string) {
    const { db } = this.archive.catalog;
    return db.getFirstAsync<StillRow>('SELECT link,state,still,stillOf FROM sources WHERE id=?', [id]);
  }

  /** At the chosen cover, or the phone's own picture without one. An older one when there is nothing better. */
  async get(id: string, coverMs: number): Promise<string | null> {
    const row = await this.archive.run(() => this.row(id));
    if (!row) {
      return null;
    }
    const atMs = coverMs > 0 ? Math.round(coverMs) : null;
    // A repair can point this id at another video while an older request is running.
    const key = `${id} ${atMs} ${row.link}`;
    const running = this.making.get(key);
    if (running) {
      return running;
    }
    const still = this.read(id, atMs, row).finally(() => this.making.delete(key));
    this.making.set(key, still);
    return still;
  }

  private async read(id: string, atMs: number | null, row: StillRow): Promise<string | null> {
    const stored = row.still === null ? null : this.file(row.still);
    const before = stored?.exists ? stored.uri : null;
    const wanted = atMs === null ? ownPicture : String(atMs);
    if (!videoLibrary || row.link === null || row.state !== 'here' || (before !== null && row.stillOf === wanted)) {
      return before;
    }
    const made = await this.make(id, row.link, atMs, wanted);
    if (made ?? before) {
      return made ?? before;
    }
    // A frame needs the video itself, which can be in iCloud.
    return atMs === null ? null : this.make(id, row.link, null, ownPicture);
  }

  private async make(id: string, link: VideoLink, atMs: number | null, of: string): Promise<string | null> {
    let picture: File | null = null;
    const done = { isKept: false };
    try {
      const { uri } = (await videoLibrary?.still(link, { atMs, edge })) ?? {};
      if (!uri) {
        return null;
      }
      picture = new File(uri);
      return await this.keep(id, link, picture, of, done);
    } catch {
      // Stored for the next time, although the account just left.
      if (!done.isKept && picture?.exists) {
        picture.delete();
      }
      return null;
    }
  }

  private keep(id: string, link: VideoLink, picture: File, of: string, done: { isKept: boolean }) {
    return this.archive.run(async () => {
      const row = await this.row(id);
      if (row?.link !== link) {
        throw new Error('Video changed');
      }
      // Never the name of the one before, however fast this goes. A screen can still be showing that one, so it
      // stays until the next sweep.
      const [, before = '0'] = row.still?.split('.') ?? [];
      const name = `${id}.${Math.max(Date.now(), Number(before) + 1)}.jpg`;
      const file = this.file(name);
      file.parentDirectory.create({ intermediates: true, idempotent: true });
      picture.moveSync(file);
      await this.archive.catalog.db.runAsync('UPDATE sources SET still=?,stillOf=? WHERE id=?', [name, of, id]);
      done.isKept = true;
      return file.uri;
    });
  }

  /** For every link that has none. Nobody waits for it, so what fails gets its turn at the next start. */
  async fill() {
    if (!videoLibrary) {
      return;
    }
    const { archive } = this;
    const rows = await archive.run(() =>
      archive.catalog.db.getAllAsync<{ id: string }>(
        "SELECT id FROM sources WHERE still IS NULL AND link IS NOT NULL AND state='here' ORDER BY rowid",
        [],
      ),
    );
    const work = async () => {
      for (let next = rows.shift(); next && archive.current(); next = rows.shift()) {
        const { id } = next;
        const row = await archive.run(() => this.row(id)).catch(() => null);
        // Somebody can have asked for it at its cover meanwhile.
        if (row?.still === null) {
          await this.get(id, 0).catch(() => null);
        }
      }
    };
    await Promise.all(Array.from({ length: sideBySide }, work));
  }

  remove(name: string | null) {
    if (name === null) {
      return;
    }
    try {
      const file = this.file(name);
      if (file.exists) {
        file.delete();
      }
    } catch {
      // The next sweep finds it again.
    }
  }

  /** On the archive's queue. Pictures that no row knows about, left by an app that ended in the middle. */
  async sweep() {
    const folder = new Directory(Paths.document, 'attempt-index', this.archive.key);
    if (!folder.exists) {
      return;
    }
    const rows = await this.archive.catalog.db.getAllAsync<{ still: string }>(
      'SELECT still FROM sources WHERE still IS NOT NULL',
      [],
    );
    const known = new Set(rows.map(({ still }) => still));
    for (const entry of folder.list()) {
      if (entry instanceof File && entry.name.endsWith('.jpg') && !known.has(entry.name)) {
        entry.delete();
      }
    }
  }
}
