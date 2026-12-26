import {
  VideoLibraryError,
  videoLibrary,
  type LinkedVideo,
  type VideoLibrary,
} from '../../../modules/video-intake/src/library';
import { canRead } from './cant-play';
import type { Archive } from './archive';
import { parseRow, type Catalog } from './catalog';
import { notifyArchive } from './changes';
import { finishDrop } from './copies';
import { linkRows, videoKey } from './link-rows';
import { ordered } from './link-version';
import { readMedia } from './types';

const film = 'film:';
const exclusion = 'exclude:';
/** The phone measures the same file a little differently than the player does. */
const sameLengthMs = 500;

type Film = { uri: string; takenMs: number; durationMs: number };
/**
 * - `sent`: in their photos, and a link in here.
 * - `kept`: the phone didn't take it, so it stays a file in Boardsesh.
 * - `later`: not now, for example because it is playing.
 * - `forget`: there is nothing left to do for it.
 */
type Outcome = 'sent' | 'kept' | 'later' | 'forget';

const setPreference = ({ db }: Catalog, key: string, setting: string) =>
  db.runAsync('INSERT OR REPLACE INTO preferences VALUES(?,?)', [key, setting]);
const clearPreference = ({ db }: Catalog, key: string) => db.runAsync('DELETE FROM preferences WHERE key=?', [key]);

/**
 * Written together with a new recording, so an app that ends right after it still knows. Until it is in their
 * photos personal storage leaves it alone, or it would hold a second one.
 */
export async function markFilm(catalog: Catalog, id: string) {
  await setPreference(catalog, exclusion + id, 'yes');
  await setPreference(catalog, film + id, 'waiting');
}

/**
 * The videos that were filmed in Boardsesh, on their way to the climber's photos. A mark in `preferences` says
 * which ones. `waiting`: nobody has tried. `refused`: the phone didn't take it. That one may go to personal
 * storage meanwhile, and until it does every return to the app tries again.
 */
export class Films {
  private holds = 0;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly archive: Archive) {}

  /**
   * Nothing moves until the returned function is called. For the camera, because a question from the phone would
   * end a take, and for posts that are being cut from a file of ours.
   */
  hold(): () => void {
    let isHolding = true;
    this.holds += 1;
    return () => {
      this.holds -= isHolding ? 1 : 0;
      isHolding = false;
    };
  }

  private marked(setting?: 'waiting') {
    return this.archive.run(async () => {
      const rows = await this.archive.catalog.db.getAllAsync<{ id: string; setting: string }>(
        `SELECT substr(key,${film.length + 1}) AS id,setting FROM preferences
         WHERE key>='${film}' AND key<'film;' ORDER BY rowid`,
        [],
      );
      return rows.filter((row) => !setting || row.setting === setting);
    });
  }

  /** Filmed, and not yet offered to the phone. One that still has to be reviewed doesn't count. */
  async countWaiting(): Promise<number> {
    const waiting = await this.marked('waiting');
    const clips = await this.archive.run(() => this.archive.catalog.byIds(waiting.map(({ id }) => id)));
    return clips.length;
  }

  /** They stay in Boardsesh for now, so personal storage may have them. Answers how many. */
  async keepHere(): Promise<number> {
    const waiting = await this.countWaiting();
    for (const { id } of await this.marked('waiting')) {
      await this.refuse(id);
    }
    this.archive.sync?.schedule();
    return waiting;
  }

  private refuse(id: string) {
    const { archive } = this;
    return archive.run(async () => {
      const { catalog } = archive;
      if ((await catalog.setting(film + id)) === undefined || (await this.isLink(id))) {
        return;
      }
      await setPreference(catalog, film + id, 'refused');
      await clearPreference(catalog, exclusion + id);
    });
  }

  private async isLink(id: string) {
    return !!(await this.archive.catalog.find(id))?.link;
  }

  /**
   * Hands the videos to the phone, one at a time. Never asks for access: without an answer from the climber they
   * wait. Answers how many of the new ones stay in Boardsesh.
   */
  send(): Promise<{ kept: number }> {
    const sending = this.last.then(() => this.sendAll());
    this.last = sending.catch(() => {});
    return sending;
  }

  private async sendAll() {
    const { archive } = this;
    const library = videoLibrary;
    let kept = 0;
    if (!library || this.holds || !archive.current()) {
      return { kept };
    }
    const films = await this.marked();
    if (!films.length) {
      return { kept };
    }
    const access = await library.access();
    if (access === 'unasked') {
      return { kept };
    }
    if (!canRead(access)) {
      return { kept: await this.keepHere() };
    }
    let isAnySent = false;
    for (const { id, setting } of films) {
      if (this.holds || !archive.current()) {
        break;
      }
      // Android holds a link before the archive knows it, and the sweep must not give that one back.
      const outcome = await archive.links.arrange(() => this.sendOne(library, id));
      isAnySent ||= outcome === 'sent';
      kept += outcome === 'kept' && setting === 'waiting' ? 1 : 0;
    }
    if (isAnySent) {
      notifyArchive();
      archive.links.added();
    }
    if (kept) {
      archive.sync?.schedule();
    }
    return { kept };
  }

  private async sendOne(library: VideoLibrary, id: string): Promise<Outcome> {
    const { archive } = this;
    const found = await archive.run(() => this.find(id));
    if (found === 'forget' || found === 'later') {
      return this.finish(library, id, found);
    }
    try {
      const { uri, takenMs, durationMs } = found;
      // The same key gives the same video, wherever an earlier try ended.
      const video = await library.save({ key: id, uri, takenMs, holder: archive.key });
      await this.check(library, video, durationMs);
      return await this.finish(library, id, await archive.run(() => this.replace(id, video)));
    } catch {
      // The archive closes with the account. Then it waits for its climber.
      archive.assertCurrent();
      await this.refuse(id);
      return 'kept';
    }
  }

  /** The phone only has to remember which video it was until that is stored in here. */
  private async finish(library: VideoLibrary, id: string, outcome: Outcome) {
    if (outcome !== 'later') {
      await library.saved(id).catch(() => {});
    }
    return outcome;
  }

  /** On the archive's queue. */
  private async find(id: string): Promise<Film | 'forget' | 'later'> {
    const { archive } = this;
    const { catalog } = archive;
    const row = await catalog.find(id);
    if (!row) {
      if (await catalog.db.getFirstAsync('SELECT 1 FROM review WHERE id=?', [id])) {
        // Filmed while they signed out, and not yet on a climb.
        return 'later';
      }
      await clearPreference(catalog, exclusion + id);
      await clearPreference(catalog, film + id);
      return 'forget';
    }
    if (row.link || row.digest !== null || row.synced !== null) {
      // It is a link, or on its way to personal storage, and one of those is enough.
      await clearPreference(catalog, film + id);
      return 'forget';
    }
    const uri = row.state === 'ready' && this.isFree(id) ? archive.uri(id) : null;
    if (uri === null) {
      return 'later';
    }
    // Before the phone has it, so personal storage doesn't start with it meanwhile.
    await setPreference(catalog, exclusion + id, 'yes');
    const { recordedAt, durationMs } = parseRow(row);
    return { uri, takenMs: recordedAt, durationMs };
  }

  private isFree(id: string) {
    return !this.holds && !this.archive.links.isOpen(id);
  }

  /** The file goes after this, so what the phone has must really play. */
  private async check(library: VideoLibrary, { link }: LinkedVideo, durationMs: number) {
    const opening = library.open(link, { network: false });
    try {
      const opened = await opening.opened;
      if (Math.abs(opened.durationMs - durationMs) > sameLengthMs) {
        throw new VideoLibraryError('unreadable');
      }
    } finally {
      opening.release();
    }
  }

  /** On the archive's queue. From the moment the link is stored, the next start can finish the rest. */
  private async replace(id: string, { link, version }: LinkedVideo): Promise<Outcome> {
    const { archive } = this;
    const { catalog } = archive;
    const row = await catalog.find(id);
    if (row && !row.link && (row.digest !== null || row.synced !== null)) {
      // Personal storage began with it before we could tell it not to.
      await clearPreference(catalog, exclusion + id);
      await clearPreference(catalog, film + id);
      return 'forget';
    }
    if (row?.state !== 'ready' || row.link || !this.isFree(id)) {
      return 'later';
    }
    const known = videoKey(link);
    if ((await linkRows(catalog.db)).some((other) => videoKey(other.link) === known)) {
      // They picked it in their photos before we got here, and two attempts can't share a video.
      throw new VideoLibraryError('busy');
    }
    readMedia({ ...version, durationMs: Math.round(version.durationMs), bytes: 1 });
    const stored = JSON.stringify(ordered(version));
    await archive.transaction(async () => {
      await catalog.db.runAsync(
        "INSERT INTO sources(id,link,version,state,copy,copyVersion) VALUES (?,?,?,'here','removing',?)",
        [id, link, stored, stored],
      );
      await clearPreference(catalog, film + id);
    });
    // The file is still there when this fails, for example because the phone was locked.
    await finishDrop(archive, id).catch(() => {});
    return 'sent';
  }
}
