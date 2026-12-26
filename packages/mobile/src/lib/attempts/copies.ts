import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { VideoLibraryError, type VideoOpening } from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';
import { parseRow, type ClipRow } from './catalog';
import { notifyArchive } from './changes';
import { isSameVideo, readVersion, VideoChanged } from './link-version';
import { followEdit, renewStill } from './link-rows';
import { linkedBytes, readClip } from './types';

type Waiting = { signal: AbortSignal; onProgress: (fraction: number) => void };
type Source = ClipRow & { address: string | null };

const spare = 1024 * 1024;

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
    const clip = readClip({ ...parseRow(row), bytes });
    await catalog.change(id, clip, Math.max(Date.now(), row.revision + 1));
  }
}

/** Inside a transaction. What plays from now on is another version than the one our trim and cover were made on. */
async function follow({ catalog }: Archive, id: string, before: string | null | undefined, now?: string | null) {
  const version = readVersion(now);
  if (version && !isSameVideo(before, now)) {
    await followEdit(catalog, id, version);
    await renewStill(catalog.db, id);
  }
}

function listen(opening: VideoOpening, { signal, onProgress }: Waiting) {
  signal.addEventListener('abort', opening.release);
  opening.onProgress(onProgress);
  if (signal.aborted) {
    opening.release();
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

/** On the archive's queue, with `making` written down. */
async function install(archive: Archive, id: string, copy: File, now: Source) {
  const bytes = copy.size;
  const movie = archive.movie(id);
  if (movie.exists) {
    movie.delete();
  }
  await copy.move(movie);
  await archive.transaction(async () => {
    if (now.copy === 'kept') {
      await follow(archive, id, now.copyVersion, now.version);
    }
    await setBytes(archive, id, bytes);
    await archive.catalog.db.runAsync("UPDATE sources SET copy='kept',copyVersion=version WHERE id=?", [id]);
  });
}

/**
 * Keeps a copy of a linked video in Boardsesh, or makes the one that is there anew. It stays the way the video is
 * now. Whatever takes long happens beside the archive's queue, in a file that the next start clears up.
 */
export async function keepCopy(archive: Archive, id: string, waiting: Waiting): Promise<void> {
  const { signal } = waiting;
  const opening = archive.openVideo(id, { network: true, original: true });
  const stopped = () => {
    if (signal.aborted || !archive.current()) {
      throw new VideoLibraryError('cancelled');
    }
  };
  // The next start deletes a file with such a name.
  const name = `.transfer-${randomUUID()}`;
  const copy = new File(archive.root, name);
  listen(opening, waiting);
  try {
    const { uri } = await opening.opened;
    await archive.links.look([id]);
    const before = await archive.run(() => source(archive, id));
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
    await archive.links.look([id]);
    stopped();
    await archive.run(async () => {
      const now = await source(archive, id);
      if (!isSameSource(before, now)) {
        throw new VideoChanged();
      }
      await mark(archive, id, 'making');
      try {
        await install(archive, id, copy, now);
      } catch (failure) {
        await finishDrop(archive, id);
        throw failure;
      }
    });
  } finally {
    signal.removeEventListener('abort', opening.release);
    opening.release();
    clear(new File(archive.root, name));
    notifyArchive();
  }
}

/** On the archive's queue. Replaying it after the app ended in the middle comes to the same. */
async function finishDrop(archive: Archive, id: string) {
  const movie = archive.movie(id);
  if (movie.exists) {
    movie.delete();
  }
  await archive.transaction(async () => {
    const row = await archive.catalog.find(id);
    await setBytes(archive, id, linkedBytes);
    await follow(archive, id, row?.copyVersion, row?.version);
    await archive.catalog.db.runAsync('UPDATE sources SET copy=NULL,copyVersion=NULL WHERE id=?', [id]);
  });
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

/** At the start, for an app that ended in the middle of one of these. The video itself is in the library anyway. */
export async function recoverCopies(archive: Archive) {
  const { db } = archive.catalog;
  const rows = await db.getAllAsync<{ id: string; copy: string; copyVersion: string | null }>(
    "SELECT id,copy,copyVersion FROM sources WHERE copy IN ('making','removing')",
    [],
  );
  for (const { id, copy, copyVersion } of rows) {
    archive.assertCurrent();
    try {
      const row = await archive.catalog.find(id);
      const movie = archive.movie(id);
      const isStill =
        copy === 'making' && copyVersion !== null && !!row && movie.exists && movie.size === parseRow(row).bytes;
      if (isStill) {
        // The new one had not taken its place yet.
        await db.runAsync("UPDATE sources SET copy='kept' WHERE id=?", [id]);
      } else {
        await finishDrop(archive, id);
      }
    } catch {
      // It stays written down until the file is within reach.
    }
  }
}
