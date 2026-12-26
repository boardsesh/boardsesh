import { File, Paths } from 'expo-file-system';
import type { VideoLink } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from './archive';
import { linkedBytes, readClip, readMedia, readProject, validId, validTimestamp } from './types';

/** An app that finds a higher number leaves the list, and the pictures next to it, alone. */
const format = 1;
const name = 'list.json';
/** Several changes in a row are one write. */
const quietMs = 1_500;
/** Set once the list of this phone was read, and never on a new phone, where the database stays behind. */
const wasRead = 'linkList';

type StoredVideo = {
  id: string;
  clip: string | null;
  link: VideoLink | null;
  sharedId: string | null;
  version: string | null;
  still: string | null;
  stillOf: string | null;
  filmedMs: number | null;
  addedAt: number | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  outcome: string | null;
  project: string | null;
};

const parse = (words: string) => JSON.parse(words) as { format?: unknown; videos?: unknown } | null;
function isNewer(words: string): boolean {
  try {
    const found = parse(words)?.format;
    return typeof found === 'number' && found > format;
  } catch {
    return false;
  }
}

const text = (input: unknown): string | null => (typeof input === 'string' ? input : null);

/** One video of the list, checked like a row of our own. Never a path, and never what it says about storage. */
function read(input: unknown) {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const { id, clip, link, sharedId, version, still, stillOf, filmedMs, addedAt, outcome, project, ...media } =
    input as Partial<StoredVideo>;
  try {
    if (!validId(id)) {
      return null;
    }
    const source = {
      id,
      link: text(link),
      sharedId: text(sharedId),
      version: text(version) && JSON.stringify(JSON.parse(text(version) ?? '')),
      still: /^[\w-]+\.\d+\.jpg$/.test(text(still) ?? '') ? text(still) : null,
      stillOf: text(stillOf),
    };
    if (typeof clip === 'string') {
      const filed = readClip({ ...JSON.parse(clip), id, bytes: linkedBytes });
      return { source, clip: JSON.stringify(filed), review: null };
    }
    const { durationMs, width, height } = readMedia({ ...(media as object), bytes: linkedBytes });
    const review = {
      filmedMs: validTimestamp(filmedMs) ? filmedMs : null,
      addedAt: validTimestamp(addedAt) ? addedAt : Date.now(),
      durationMs,
      width,
      height,
      outcome: outcome === 'send' || outcome === 'try' ? outcome : null,
      project: typeof project === 'string' ? JSON.stringify(readProject(JSON.parse(project))) : null,
    };
    return { source, clip: null, review };
  } catch {
    return null;
  }
}

/**
 * The list of linked videos next to their stills, in the one folder that moves along to a new phone. The archive
 * itself stays out of the phone's backup, because it holds whole videos. Written after every change and read only
 * once, before the first write on this phone.
 */
export class LinkList {
  private isRead = false;
  private written: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly archive: Archive) {}

  /** Until then the pictures in the folder can belong to a list that is not read yet. */
  get isOurs() {
    return this.isRead;
  }

  private file(extension = '') {
    return new File(Paths.document, 'attempt-index', this.archive.key, name + extension);
  }

  /** At the start, before anything else looks at the folder. */
  async restore(): Promise<void> {
    const { archive } = this;
    const { catalog } = archive;
    if (await catalog.setting(wasRead)) {
      this.isRead = true;
      return;
    }
    const videos = await this.stored();
    if (!videos) {
      return;
    }
    await archive.transaction(async () => {
      for (const video of videos.map(read)) {
        if (video) {
          await this.bringBack(video);
        }
      }
      await catalog.db.runAsync("INSERT OR REPLACE INTO preferences VALUES(?,'yes')", [wasRead]);
    });
    this.isRead = true;
  }

  /** `null`: there is a list, and this app can't read it. Then it stays as it is until one that can. */
  private async stored(): Promise<unknown[] | null> {
    // The new one waits next to it for a moment. An app that ended right then left only that.
    for (const file of [this.file(), this.file('.new')]) {
      if (!file.exists) {
        continue;
      }
      const words = await file.text();
      let list: ReturnType<typeof parse>;
      try {
        list = parse(words);
      } catch {
        // Cut off in the middle of a write. There is nothing in it for any app.
        continue;
      }
      return list?.format === format && Array.isArray(list.videos) ? list.videos : null;
    }
    return [];
  }

  private async bringBack({ source, clip, review }: NonNullable<ReturnType<typeof read>>) {
    const { db } = this.archive.catalog;
    const { id, link, sharedId, version, still, stillOf } = source;
    if (await db.getFirstAsync('SELECT 1 FROM clips WHERE id=?1 UNION ALL SELECT 1 FROM review WHERE id=?1', [id])) {
      return;
    }
    if (clip !== null) {
      await db.runAsync("INSERT INTO clips(id,payload,revision,state) VALUES (?,?,?,'ready')", [id, clip, Date.now()]);
    } else if (review) {
      const { filmedMs, addedAt, durationMs, width, height, outcome, project } = review;
      await db.runAsync(
        `INSERT INTO review(id,filmedMs,addedAt,durationMs,width,height,bytes,outcome,project,state)
         VALUES (?,?,?,?,?,?,?,?,?,'ready')`,
        [id, filmedMs, addedAt, durationMs, width, height, linkedBytes, outcome, project],
      );
    }
    await db.runAsync(
      "INSERT OR REPLACE INTO sources(id,link,sharedId,version,state,still,stillOf) VALUES (?,?,?,?,'unmatched',?,?)",
      [
        id,
        // An iPhone can know its videos by the same id after a move. On Android the number is another video's here.
        link?.startsWith('ph://') ? link : null,
        sharedId,
        version,
        still,
        stillOf,
      ],
    );
    await db.runAsync("INSERT OR REPLACE INTO preferences VALUES('exclude:'||?,'yes')", [id]);
  }

  /** Something in the archive changed. */
  readonly changed = () => {
    if (this.timer === null && this.isRead) {
      this.timer = setTimeout(() => void this.save(), quietMs);
    }
  };

  /** Right away, for when the app may not get another moment. */
  save(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.writing = this.writing
      .then(() => this.write())
      .catch(() => {
        // Every change, and the next start, tries again.
      });
    return this.writing;
  }

  private async write() {
    const { archive } = this;
    if (!this.isRead || !archive.current()) {
      return;
    }
    // The cut in the row was made on the copy when there is one, and a copy stays behind.
    const videos = await archive.run(() =>
      archive.catalog.db.getAllAsync<StoredVideo>(
        `SELECT sources.id,clips.payload AS clip,link,sharedId,COALESCE(copyVersion,version) AS version,still,stillOf,
           filmedMs,addedAt,review.durationMs,review.width,review.height,outcome,project
         FROM sources LEFT JOIN clips ON clips.id=sources.id AND clips.state<>'removing'
           LEFT JOIN review ON review.id=sources.id AND review.state<>'removing'
         WHERE clips.id IS NOT NULL OR review.id IS NOT NULL ORDER BY sources.rowid`,
        [],
      ),
    );
    const list = JSON.stringify({ format, videos });
    const file = this.file();
    if (this.written === null && file.exists) {
      const words = await file.text();
      if (isNewer(words)) {
        // A newer app wrote it, and this one can't say everything that is in there. The rows are safe in here.
        return;
      }
      this.written = words;
    }
    if (this.written === list || (!videos.length && !file.exists)) {
      return;
    }
    const next = this.file('.new');
    next.parentDirectory.create({ intermediates: true, idempotent: true });
    await next.write(list);
    next.moveSync(file, { overwrite: true });
    this.written = list;
  }

  close() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
