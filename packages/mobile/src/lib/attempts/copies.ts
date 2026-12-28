import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { VideoLibraryError } from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';
import { storedClip, type ClipRow } from './catalog';
import { notifyArchive } from './changes';
import { isSameVideo, readVersion, VideoChanged } from './link-version';
import { followEdit, renewStill, sameSlowMotion } from './link-rows';
import { openSteady } from './open-latest';
import { originalWhenDamaged } from './playable-attempts';
import { linkedBytes, readClip, validId, type Attempt } from './types';

type Waiting = { signal: AbortSignal; onProgress: (fraction: number) => void };
type Source = ClipRow & { address: string | null };

const spare = 1024 * 1024;
const earlierName = '.earlier';

async function source(archive: Archive, id: string): Promise<Source> {
  const row = await archive.catalog.find(id);
  if (!row?.link || row.state !== 'ready') {
    throw new VideoLibraryError('gone');
  }
  const { link: address } =
    (await archive.catalog.db.getFirstAsync<{ link: string | null }>('SELECT link FROM sources WHERE id=?', [id])) ??
    {};
  return { ...row, address: address ?? null };
}

const isSameSource = (before: Source, now: Source) =>
  before.address === now.address && isSameVideo(before.version, now.version);

const mark = ({ catalog }: Archive, id: string, copy: 'making' | 'removing') =>
  catalog.db.runAsync('UPDATE sources SET copy=? WHERE id=?', [copy, id]);

/** Inside a transaction. The size in the row says whose file it is: zero is refused by an app from before links. */
async function setBytes({ catalog }: Archive, id: string, bytes: number) {
  const row = await catalog.find(id);
  if (row) {
    const clip = readClip({ ...storedClip(row), bytes });
    await catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  }
}

/** Inside a transaction. What plays from now on is another version than the one our trim and cover were made on. */
async function follow({ catalog }: Archive, id: string, row: ClipRow) {
  const version = readVersion(row.version);
  const kept = readVersion(row.copyVersion);
  if (version && kept && !isSameVideo(row.copyVersion, row.version)) {
    if (sameSlowMotion(storedClip(row).durationMs, kept, version)) {
      return;
    }
    await followEdit(catalog, id, version);
    await renewStill(catalog.db, id);
  }
}

function clear(file: File) {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // The next start tries again.
  }
}

/** Where a copy waits until the one that takes its place is safe. It can be the last one there is of a video. */
const earlier = (archive: Archive, id: string) => new File(archive.root, id + earlierName);

/** On the archive's queue. The file is in its place, so from here on it is the copy. */
async function settle(archive: Archive, id: string) {
  const { size } = archive.movie(id);
  await archive.transaction(async () => {
    const row = await archive.catalog.find(id);
    if (row?.copyVersion) {
      await follow(archive, id, row);
    }
    await setBytes(archive, id, size);
    // Stamp only on install. Subsequent edits to the trim, outcome or log leave this file intact.
    await archive.catalog.db.runAsync(
      `UPDATE sources SET copy='kept',
         copyVersion=json_set(version,'$.installedRevision',(SELECT revision FROM clips WHERE id=?1))
       WHERE id=?1`,
      [id],
    );
  });
  clear(earlier(archive, id));
}

/** On the archive's queue. The way it was before a new copy was made. */
async function takeBack(archive: Archive, id: string) {
  const before = earlier(archive, id);
  const movie = archive.movie(id);
  if (before.exists) {
    if (movie.exists) {
      movie.delete();
    }
    await before.move(movie);
  } else if (!movie.exists || !(await archive.catalog.find(id))?.copyVersion) {
    // There was none.
    return finishDrop(archive, id);
  }
  await archive.catalog.db.runAsync("UPDATE sources SET copy='kept' WHERE id=?", [id]);
}

/** On the archive's queue, with `making` written down. */
async function install(archive: Archive, id: string, copy: File) {
  const movie = archive.movie(id);
  if (movie.exists) {
    await movie.move(earlier(archive, id));
  }
  await copy.move(archive.movie(id));
  await settle(archive, id);
}

/**
 * Keeps a copy of a linked video in Boardsesh, or makes the one that is there anew. It stays the way the video is
 * now. Whatever takes long happens beside the archive's queue, in a file that the next start clears up.
 */
export async function keepCopy(archive: Archive, id: string, waiting: Waiting): Promise<void> {
  const { signal } = waiting;
  const read = async () => {
    const key = await archive.run(() => source(archive, id));
    return { key, now: key };
  };
  const { opened, release } = openSteady<Source, Source>({
    open: () => archive.openVideo(id, { network: true, original: true }),
    before: read(),
    read: async () => {
      await archive.links.look([id]);
      return read();
    },
    isSame: isSameSource,
    onProgress: waiting.onProgress,
  });
  const stopped = () => {
    if (signal.aborted || !archive.current()) {
      throw new VideoLibraryError('cancelled');
    }
  };
  // The next start deletes a file with such a name.
  const name = `.transfer-${randomUUID()}`;
  const copy = new File(archive.root, name);
  signal.addEventListener('abort', release);
  if (signal.aborted) {
    release();
  }
  try {
    const { uri, now: before } = await opened;
    const original = new File(uri);
    const bytes = original.size;
    if (bytes <= linkedBytes) {
      throw new VideoLibraryError('unreadable');
    }
    if (Paths.availableDiskSpace < bytes + spare) {
      throw new VideoLibraryError('full');
    }
    stopped();
    await original.copy(copy);
    if (copy.size !== bytes) {
      throw new VideoLibraryError('unreadable');
    }
    if (!(await archive.links.look([id])).has(id)) {
      throw new VideoLibraryError('unreadable');
    }
    stopped();
    await archive.run(async () => {
      const now = await source(archive, id);
      if (!isSameSource(before, now)) {
        throw new VideoChanged();
      }
      const left = earlier(archive, id);
      if (left.exists) {
        // Of an update that was done. Later it could pass for the one that this update has to put back.
        left.delete();
      }
      await mark(archive, id, 'making');
      try {
        await install(archive, id, copy);
      } catch (failure) {
        await takeBack(archive, id);
        throw failure;
      }
    });
  } finally {
    signal.removeEventListener('abort', release);
    release();
    clear(new File(archive.root, name));
    notifyArchive();
  }
}

/** On the archive's queue. Replaying it after the app ended in the middle comes to the same. */
export async function finishDrop(archive: Archive, id: string) {
  const movie = archive.movie(id);
  if (movie.exists) {
    movie.delete();
  }
  await archive.transaction(async () => {
    const row = await archive.catalog.find(id);
    await setBytes(archive, id, linkedBytes);
    if (row) {
      await follow(archive, id, row);
    }
    await archive.catalog.db.runAsync('UPDATE sources SET copy=NULL,copyVersion=NULL WHERE id=?', [id]);
  });
}

/** On the archive's queue. Without its file it is an ordinary link again, with the edits that the copy kept out. */
export async function withoutLostCopy(archive: Archive, clip: Attempt): Promise<Attempt> {
  if (!clip.isKept) {
    return clip;
  }
  const movie = archive.movie(clip.id);
  if (movie.exists) {
    // A damaged one doesn't play. It is not deleted here, because a phone that is locked can misread it.
    if (movie.size === clip.bytes) {
      return clip;
    }
    return originalWhenDamaged(archive, clip);
  }
  await finishDrop(archive, clip.id);
  const [now] = await archive.catalog.byIds([clip.id]);
  return now ?? clip;
}

/**
 * Gives the space of a copy back, after making sure that the video itself still opens. One that is only in iCloud
 * is there as well, and isn't fetched for this.
 */
export async function dropCopy(archive: Archive, id: string): Promise<void> {
  const opening = archive.openVideo(id, { network: false, original: true });
  try {
    await opening.opened.catch((failure: unknown) => {
      if (!(failure instanceof VideoLibraryError) || failure.code !== 'cloud') {
        throw failure;
      }
    });
  } finally {
    opening.release();
  }
  try {
    await archive.run(async () => {
      if ((await source(archive, id)).copy === 'kept') {
        await mark(archive, id, 'removing');
        await finishDrop(archive, id);
      }
    });
  } finally {
    notifyArchive();
  }
}

/** What copies of these would take. The phone doesn't say it for a video that is only in iCloud. */
export async function copySizes(archive: Archive, ids: readonly string[]) {
  let bytes = 0;
  let inCloud = 0;
  for (const id of ids) {
    const opening = archive.openVideo(id, { network: false, original: true });
    try {
      bytes += new File((await opening.opened).uri).size;
    } catch (failure) {
      if (!(failure instanceof VideoLibraryError) || failure.code !== 'cloud') {
        throw failure;
      }
      inCloud += 1;
    } finally {
      opening.release();
    }
  }
  return { bytes, inCloud };
}

/**
 * At the start, for an app that ended in the middle of one of these. A file only ever gets its place once it is
 * complete, and nobody asked for it to go, so it stays: the video can have left their photos since.
 */
export async function recoverCopies(archive: Archive) {
  const { db } = archive.catalog;
  const rows = await db.getAllAsync<{ id: string; copy: string; copyVersion: string | null }>(
    "SELECT id,copy,copyVersion FROM sources WHERE copy IN ('making','removing')",
    [],
  );
  for (const { id, copy, copyVersion } of rows) {
    archive.assertCurrent();
    try {
      if (copy === 'removing') {
        await finishDrop(archive, id);
      } else if (copyVersion === null && archive.movie(id).exists) {
        await settle(archive, id);
      } else {
        await takeBack(archive, id);
      }
    } catch {
      // It stays written down until the file is within reach.
    }
  }
}

/** Every update that was done lets go of the copy before it. This is for one that ended right before that. */
export async function sweepEarlier(archive: Archive, file: File) {
  const id = file.name.slice(0, -earlierName.length);
  if (file.name.endsWith(earlierName) && validId(id)) {
    const row = await archive.catalog.find(id);
    if (row?.copy !== 'making') {
      clear(file);
    }
  }
}
