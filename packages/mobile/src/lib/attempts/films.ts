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
import { linkRows, measureAgain, videoKey } from './link-rows';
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
 * Where a video is on its way.
 * - `waiting`: nobody has tried, or the first try is going on. `again`: another try is.
 * - `refused`: the phone didn't take it, and the climber still has to hear that. `told`: they did.
 * Personal storage may have the last two, and keeps away from the others (`pendingUploads`), or there would be two.
 */
type Mark = 'waiting' | 'again' | 'refused' | 'told';
const whileTrying: Record<Mark, Mark> = { waiting: 'waiting', refused: 'waiting', again: 'again', told: 'again' };
const whenRefused: Record<Mark, Mark> = { waiting: 'refused', refused: 'refused', again: 'told', told: 'told' };

/** Written together with a new recording, so an app that ends right after it still knows. */
export const markFilm = (catalog: Catalog, id: string) => setPreference(catalog, film + id, 'waiting');

/**
 * The videos that were filmed in Boardsesh, on their way to the climber's photos. A mark in `preferences` says
 * which ones. One that the phone didn't take is tried again each time the app comes back.
 */
export class Films {
  private holds = 0;
  /** How many `keepHere` wait for the video that is being saved. The ones after it stay. */
  private stops = 0;
  private readonly lent = new Set<string>();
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

  /** For the moment until the next screen is open, which then holds them by itself. */
  holdBriefly() {
    setTimeout(this.hold(), 5_000);
  }

  /** Another app has the file now, and nobody hears when it is done. It stays until the app starts again. */
  lend(id: string) {
    this.lent.add(id);
  }

  private marked(...marks: Mark[]) {
    return this.archive.run(() =>
      this.archive.catalog.db.getAllAsync<{ id: string; mark: Mark }>(
        `SELECT substr(key,${film.length + 1}) AS id,setting AS mark FROM preferences
         WHERE key>='${film}' AND key<'film;' AND setting IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
        [JSON.stringify(marks)],
      ),
    );
  }

  /** One that still has to be reviewed doesn't count. */
  private async listed(...marks: Mark[]) {
    const marked = await this.marked(...marks);
    return this.archive.run(() => this.archive.catalog.byIds(marked.map(({ id }) => id)));
  }

  /** Filmed, and not yet with the phone. */
  async countWaiting(): Promise<number> {
    return (await this.listed('waiting', 'again')).length;
  }

  /** How many stayed in Boardsesh that the climber didn't know about. Each is only counted once. */
  async takeRefused(): Promise<number> {
    let count = 0;
    for (const { id } of await this.listed('refused')) {
      // Another try can have begun since, and that one may work.
      const was = await this.change(id, (mark) => (mark === 'refused' ? 'told' : mark));
      count += was === 'refused' ? 1 : 0;
    }
    return count;
  }

  /** They stay in Boardsesh for now, so personal storage may have them. `quietly` when there is nothing to tell. */
  keepHere({ quietly = false } = {}): Promise<void> {
    // One that is being saved is let through first. The phone may have it already, and storage would be a second.
    this.stops += 1;
    const keeping = this.last
      .then(() => this.refuseAll(quietly))
      .finally(() => {
        this.stops -= 1;
      });
    this.last = keeping.catch(() => {});
    return keeping;
  }

  private async refuseAll(quietly: boolean) {
    const waiting = await this.marked('waiting', 'again');
    for (const { id } of waiting) {
      await this.change(id, (mark) => (quietly ? 'told' : whenRefused[mark]));
    }
    if (waiting.length) {
      this.archive.sync?.schedule();
    }
  }

  /** Gives the mark from before. */
  private change(id: string, next: (mark: Mark) => Mark) {
    const { archive } = this;
    return archive.run(async () => {
      const mark = (await archive.catalog.setting(film + id)) as Mark | undefined;
      if (mark !== undefined) {
        await setPreference(archive.catalog, film + id, next(mark));
      }
      return mark;
    });
  }

  /** Hands the videos to the phone, one at a time. Never asks for access: without an answer they wait. */
  send(): Promise<void> {
    const sending = this.last.then(() => this.sendAll());
    this.last = sending.catch(() => {});
    return sending;
  }

  private async sendAll() {
    const { archive } = this;
    const library = videoLibrary;
    if (!library || this.holds || this.stops || !archive.current()) {
      return;
    }
    const films = await this.marked('waiting', 'again', 'refused', 'told');
    if (!films.length) {
      return;
    }
    const access = await library.access();
    if (access === 'unasked') {
      return;
    }
    if (!canRead(access)) {
      await this.refuseAll(false);
      return;
    }
    const outcomes = new Set<Outcome>();
    for (const { id } of films) {
      if (this.holds || this.stops || !archive.current()) {
        break;
      }
      // Android holds a link before the archive knows it, and the sweep must not give that one back.
      outcomes.add(await archive.links.arrange(() => this.sendOne(library, id)));
    }
    if (outcomes.has('sent')) {
      notifyArchive();
      archive.links.added();
    }
    if (outcomes.has('kept')) {
      archive.sync?.schedule();
    }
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
      // With `later` the mark stays as it is: the phone has the video, so personal storage still keeps away.
      return await this.finish(library, id, await archive.run(() => this.replace(id, video)));
    } catch {
      // The archive closes with the account. Then it waits for its climber.
      archive.assertCurrent();
      await this.change(id, (mark) => whenRefused[mark]);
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
    const mark = (await catalog.setting(film + id)) as Mark;
    await setPreference(catalog, film + id, whileTrying[mark]);
    const { recordedAt, durationMs } = parseRow(row);
    return { uri, takenMs: recordedAt, durationMs };
  }

  private isFree(id: string) {
    return !this.holds && !this.lent.has(id) && !this.archive.links.isOpen(id);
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
      await setPreference(catalog, exclusion + id, 'yes');
      await clearPreference(catalog, film + id);
      // The phone can measure it a little differently, and by its own measure it is found again on a new phone.
      await measureAgain(catalog, id, version);
    });
    // The file is still there when this fails, for example because the phone was locked.
    await finishDrop(archive, id).catch(() => {});
    return 'sent';
  }
}
