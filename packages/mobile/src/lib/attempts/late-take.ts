import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import { markFilm } from './films';
import { stageReview } from './review';
import { readProject, validId, validTimestamp, type AttemptProject } from './types';

const folder = 'interrupted-camera';

type Descriptor = {
  version: 1;
  owner: string;
  project: AttemptProject;
  started: number;
  bytes: number;
  cameraName: string;
  /** Missing in one from before filmed videos went to the climber's photos. */
  isFilm?: boolean;
};

// Both native recorders generate Camera/<UUID> in this app's cache. Rebuild
// the path every time. A descriptor cannot select a library URL or another folder.
function cameraFile(name: unknown) {
  if (typeof name !== 'string' || !validId(name.slice(0, -4)) || !/\.(mov|mp4)$/i.test(name)) {
    return null;
  }
  return new File(Paths.cache, 'Camera', name);
}

/**
 * Reserve one destination before starting the camera. Expo can finish the movie
 * after sign-out. This closure never uses the retired connection or a new login.
 */
export function reserveLateTake(archive: Archive, project: AttemptProject, started: number, { isFilm = false } = {}) {
  archive.assertCurrent();
  const { root, key } = archive;
  const target = readProject(project);
  const id = randomUUID().toLowerCase();
  let used = false;
  return (uri: string) => {
    if (used) {
      return;
    }
    used = true;
    try {
      const source = cameraFile(uri.split('/').at(-1));
      if (!source || source.uri !== uri || !source.exists || source.size <= 0) {
        return;
      }
      const directory = new Directory(root, folder);
      directory.create({ idempotent: true });
      const descriptor = new File(directory, id + '.json');
      const movie = new File(directory, id + '.mp4');
      if (movie.exists || descriptor.exists) {
        return;
      }
      const record: Descriptor = {
        version: 1,
        owner: key,
        project: target,
        started,
        bytes: source.size,
        cameraName: source.name,
        ...(isFilm ? { isFilm } : {}),
      };
      descriptor.writeSync(JSON.stringify(record));
      // Same-volume rename. Do not open, decode or expose the movie under the new login.
      source.moveSync(movie);
    } catch {
      // A locked volume may refuse the move. Never delete the original on failure.
    }
  };
}

async function recoverTake(archive: Archive, descriptor: File, id: string) {
  if (descriptor.size > 65536) {
    return;
  }
  const saved = JSON.parse(await descriptor.text()) as Partial<Descriptor>;
  if (saved.version !== 1 || saved.owner !== archive.key || !validTimestamp(saved.started)) {
    return;
  }
  const project = readProject(saved.project);
  const movie = new File(archive.root, folder, id + '.mp4');
  archive.assertCurrent();
  if (!movie.exists) {
    // The process may have stopped between the final rename and marker removal.
    if (archive.uri(id)) {
      descriptor.delete();
      return;
    }
    // Or the first rename out of the camera cache was interrupted. Retry it
    // only for this account's exact finalized file, before decoding it.
    const source = cameraFile(saved.cameraName);
    if (archive.movie(id).exists || !source?.exists || source.size <= 0 || source.size !== saved.bytes) {
      return;
    }
    source.moveSync(movie);
  }
  if (movie.size !== saved.bytes || movie.size <= 0) {
    return;
  }
  const { lookAtVideo } = await import('../share-video/look-at-video');
  archive.assertCurrent();
  const started = saved.started;
  const checked = await lookAtVideo(movie.uri, started);
  if (typeof checked === 'string') {
    return;
  }
  const { video } = checked;
  await archive.run(async () => {
    const destination = archive.movie(id);
    const { db } = archive.catalog;
    if (destination.exists || !movie.exists || movie.size !== saved.bytes) {
      return;
    }
    // Use the inbox journal. Recovery of an interrupted rename is handled by
    // Archive.recover, and personal storage never sees an unreviewed take.
    await stageReview(db, {
      id,
      filmedMs: started,
      addedAt: Date.now(),
      durationMs: Math.round(video.seconds * 1000),
      width: video.width,
      height: video.height,
      bytes: movie.size,
      outcome: null,
      project,
    });
    archive.assertCurrent();
    if (saved.isFilm === true) {
      await markFilm(archive.catalog, id);
    }
    await db.runAsync("UPDATE review SET project=? WHERE id=? AND state='importing'", [JSON.stringify(project), id]);
    archive.assertCurrent();
    movie.moveSync(destination);
    await db.runAsync("UPDATE review SET state='ready' WHERE id=?", [id]);
    archive.assertCurrent();
    notifyArchive();
    descriptor.delete();
  });
}

/** Check just the account's interrupted captures. No player or archive scan on the usual path. */
export async function recoverLateTakes(archive: Archive) {
  try {
    const directory = new Directory(archive.root, folder);
    if (!archive.current() || !directory.exists) {
      return;
    }
    for (const entry of directory.list()) {
      if (!archive.current()) {
        return;
      }
      const id = entry.name.slice(0, -5);
      if (entry instanceof File && entry.name.endsWith('.json') && validId(id)) {
        try {
          await recoverTake(archive, entry, id);
        } catch {
          // Each take can be retried independently on the owner's next open.
        }
      }
    }
  } catch {
    // A locked directory must not prevent access to the rest of the archive.
  }
}
