// The wall photograph kept for offline use (issue #5448).
//
// Every other board background is bundled inside the IPA/APK. A spray wall's is
// a photograph in the PRIVATE R2 bucket, so it has to be fetched — and a garage
// with no signal is exactly where a wall is climbed, so fetching it "when the
// board opens" is too late. `syncSprayWalls` ships a short-lived presigned URL
// alongside the wall's row, and this turns it into bytes on disk while the phone
// still has a connection.
//
// Three rules shape it.
//
//  1. **`Paths.document`, not `Paths.cache`.** The renderer's own photo cache
//     (SW-07, `spray-photo-cache.ts`) lives under `Paths.cache`, which the OS may
//     reclaim whenever it likes and which `sweep-caches.ts` prunes on a budget.
//     A photo that vanished the night before a session is the failure this slice
//     exists to prevent, so the offline copy sits in the durable directory the
//     SQLite database itself lives in, and no sweeper walks it.
//  2. **`photo_key` is the identity, never the URL.** A presigned signature is
//     different on every read and dead fifteen minutes later. The file is named
//     after the key, which is what actually decides whether two reads are the
//     same picture, and the URL is used once and forgotten.
//  3. **A partial download is never left under the real name.** Android streams
//     the response body straight into the destination, so a request that fails
//     part-way can leave a truncated JPEG behind — and a truncated JPEG under the
//     real name is worse than no file, because every later read sees `exists` and
//     hands the decoder garbage. Downloads land on `.part` and only a completed
//     one is moved into place.

import { Directory, File, Paths } from 'expo-file-system';
import { sprayPrivacyGeneration } from './spray-privacy-generation';

let storeGeneration = 0;
/**
 * Moves whenever this store deletes a photo. Readers that remember "this key is
 * on disk" (`spray-photo-cache.ts`) fold it into their memo key, so nothing this
 * store reclaims is handed out from a memo afterwards. A write never moves it:
 * a memo only remembers files that exist.
 */
let deleteEpoch = 0;

/** See `deleteEpoch`. */
export function sprayPhotoStoreEpoch(): number {
  return deleteEpoch;
}
const keyGenerations = new Map<string, number>();
function writeGeneration(photoKey: string, layoutId?: number): string {
  return `${sprayPrivacyGeneration(layoutId)}-${storeGeneration}-${keyGenerations.get(photoKey) ?? 0}`;
}

/** Directory under `Paths.document` holding one file per mirrored wall photo. */
export const SPRAY_PHOTO_STORE_DIR_NAME = 'spray-wall-photos';

/**
 * Whether this platform has a durable store at all. True here; the browser twin
 * says false, so the sink can tell "the download failed, retry it" apart from
 * "there is nowhere to put bytes on this platform, stop asking".
 */
export const SPRAY_PHOTO_STORE_AVAILABLE = true;

/**
 * A filesystem-safe name for an object key.
 *
 * Keys are server-generated (`sprayWallPhotoKey`) and look like
 * `spray-walls/<uuid>/<photoId>.jpg`, so they carry slashes. Flattening every
 * character outside `[A-Za-z0-9._-]` to `_` keeps the store one flat directory —
 * no nested `create` calls, nothing that can escape the directory via `..`, and
 * a name short enough for every filesystem we run on.
 *
 * Collisions are not a correctness problem the way they would be for a cache
 * key: two different keys that flatten to the same name would fight over one
 * file, and each would simply re-download. They cannot happen in practice —
 * a key's uuid and photo id are hex and hyphens.
 */
export function sprayPhotoStoreFileName(photoKey: string): string {
  return photoKey.replace(/[^A-Za-z0-9._-]/g, '_');
}

function storeDirectory(): Directory {
  return new Directory(Paths.document, SPRAY_PHOTO_STORE_DIR_NAME);
}

function storeFile(photoKey: string): File {
  return new File(storeDirectory(), sprayPhotoStoreFileName(photoKey));
}

function partialFile(photoKey: string, generation?: string): File {
  return new File(storeDirectory(), `${sprayPhotoStoreFileName(photoKey)}${generation ? `-${generation}` : ''}.part`);
}

function deleteQuietly(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // A file we cannot remove is a file the next download overwrites.
  }
}

/**
 * The stored photo's path, or `null` when it is not on disk.
 *
 * Synchronous: the render path resolves a background without awaiting anything,
 * and `exists` is a single `stat` behind a JSI getter, not a directory walk.
 */
export function tryGetStoredSprayPhotoPathSync(photoKey: string | null | undefined): string | null {
  if (!photoKey) {
    return null;
  }
  try {
    const file = storeFile(photoKey);
    if (!file.exists) {
      return null;
    }
    // The native decoders behind the board renderer want a path, not a URI —
    // matching `toFilesystemPath` in background-image-cache.ts.
    return file.uri.replace(/^file:\/\//, '');
  } catch {
    // An unreadable directory is "not stored", never a throw on the draw path.
    return null;
  }
}

/**
 * Downloads that have not settled yet, keyed by `photo_key`.
 *
 * Two calls for the same key would otherwise both pass the `exists` check, both
 * stream into the same `.part`, and then race on the move: the loser's
 * `moveSync` throws (the file it wants is already gone) and its catch deletes
 * the destination the winner just wrote — erasing a photograph that downloaded
 * fine. Overlap is not theoretical: a manual `triggerSync` can run alongside a
 * scheduled cycle, and a rewound cursor re-offers the same wall.
 *
 * Joining the in-flight promise makes the second caller wait for the first
 * rather than fight it, which is also what it wanted: the same bytes.
 */
type PhotoDownload = { photoKey: string; promise: Promise<string | null> };
const downloadsInFlight = new Map<string, PhotoDownload>();

/**
 * Download a wall photo into the durable store, unless it is already there.
 *
 * Returns the path on success and `null` on every failure — a dead signature, a
 * download that threw, a directory that would not create. A wall with holds and
 * no photo still renders; a sync cycle that failed because of a JPEG would not.
 *
 * Idempotent and cheap to call on every pull: a photo already on disk costs one
 * `stat`. The key changes only when the wall's published version changes, so a
 * reset fetches exactly one new file. Concurrent calls for one key share a
 * single download — see `downloadsInFlight`.
 */
export function storeSprayPhoto(
  photoKey: string,
  photoUrl: string,
  layoutId?: number,
  // The renderer's cached copy of the same object, when the climber opened the
  // wall before downloading it (`findCachedSprayPhotoForObjectKey`). The key is
  // the identity, so those bytes ARE this photo: copying them saves the
  // download. A copy that fails falls back to the URL.
  cachedCopyPath?: string | null,
): Promise<string | null> {
  const generation = writeGeneration(photoKey, layoutId);
  const downloadKey = `${generation}:${photoKey}`;
  const existing = tryGetStoredSprayPhotoPathSync(photoKey);
  if (existing) {
    return Promise.resolve(existing);
  }

  // Defence in depth on a URL we did not build. It arrives over the
  // authenticated GraphQL channel and is a presigned https URL every time, but
  // `File.downloadFileAsync` will happily read a `file://` path — so a bug or a
  // compromise upstream could copy an arbitrary local file into the photo store
  // and render it as somebody's wall. An https scheme is the whole contract, and
  // there is no legitimate payload this rejects.
  if (!photoUrl.startsWith('https://')) {
    return Promise.resolve(null);
  }

  const inFlight = downloadsInFlight.get(downloadKey);
  // The URL is deliberately not compared: two signatures over the same key are
  // the same picture, and the newer caller wants the bytes, not its own request.
  if (inFlight) {
    return inFlight.promise;
  }

  const download = downloadSprayPhoto(photoKey, photoUrl, generation, layoutId, cachedCopyPath).finally(() => {
    if (downloadsInFlight.get(downloadKey)?.promise === download) {
      downloadsInFlight.delete(downloadKey);
    }
  });
  downloadsInFlight.set(downloadKey, { photoKey, promise: download });
  return download;
}

/**
 * Copy the renderer's cached file into `partial`. `false` on any failure — a
 * cache file the sweeper or the OS took between the lookup and the copy is the
 * likely one — after removing whatever the copy left, so the caller can download.
 */
async function copyCachedPhoto(cachedCopyPath: string, partial: File): Promise<boolean> {
  try {
    await new File(`file://${cachedCopyPath}`).copy(partial);
    return partial.exists;
  } catch {
    deleteQuietly(partial);
    return false;
  }
}

async function downloadSprayPhoto(
  photoKey: string,
  photoUrl: string,
  generation: string,
  layoutId?: number,
  cachedCopyPath?: string | null,
): Promise<string | null> {
  const destination = storeFile(photoKey);
  const partial = partialFile(photoKey, generation);
  try {
    storeDirectory().create({ intermediates: true, idempotent: true });
    // Leftovers from a download this process did not finish: a `.part` was never
    // complete, and there is no destination (the check above said so).
    deleteQuietly(partial);

    const copied = cachedCopyPath ? await copyCachedPhoto(cachedCopyPath, partial) : false;
    const downloaded = copied ? partial : await File.downloadFileAsync(photoUrl, partial, { idempotent: true });
    // A teardown may have deleted .part while native I/O was still streaming.
    // Its generation has moved, so the body is discarded; a replacement stages
    // under its own generation-named .part and never shares this one.
    if (generation !== writeGeneration(photoKey, layoutId)) {
      deleteQuietly(partial);
      return null;
    }
    downloaded.moveSync(destination);
    return destination.uri.replace(/^file:\/\//, '');
  } catch {
    deleteQuietly(partial);
    if (generation === writeGeneration(photoKey, layoutId)) {
      deleteEpoch += 1;
      deleteQuietly(destination);
    }
    return null;
  }
}

/**
 * Delete the stored photo for one object key.
 *
 * Called when a climber removes a downloaded wall: `removeBoardScopeData` deletes
 * the `spray_walls` row inside its transaction and hands the key here afterwards,
 * because the engine has no filesystem. Deleting the row alone would leave a
 * multi-megabyte JPEG in the durable directory with nothing on disk naming it —
 * unreachable, unswept, and still a photograph of somebody's wall.
 *
 * Best-effort and silent: the row is already gone, and a file we could not remove
 * must not turn a completed teardown into a failure.
 */
export function deleteStoredSprayPhoto(photoKey: string | null | undefined): void {
  if (!photoKey) {
    return;
  }
  // Keep the revoked epoch until sign-out advances storeGeneration. Removing it
  // here would reset the effective epoch to zero and admit an old completion.
  keyGenerations.set(photoKey, (keyGenerations.get(photoKey) ?? 0) + 1);
  deleteEpoch += 1;
  deleteQuietly(storeFile(photoKey));
  deleteQuietly(partialFile(photoKey));
  try {
    const directory = storeDirectory();
    if (!directory.exists) {
      return;
    }
    const name = sprayPhotoStoreFileName(photoKey);
    for (const entry of directory.list()) {
      if (entry.name.startsWith(`${name}-`) && entry.name.endsWith('.part')) {
        try {
          entry.delete();
        } catch {
          /* A completing download retries removal. */
        }
      }
    }
  } catch {
    /* Best effort, like the final file removal. */
  }
}

/**
 * Delete every stored photo whose key no wall on this device claims any more.
 *
 * The store is keyed by `photo_key`, and a reset mints a new one — so without
 * this, every reset of every wall leaves its predecessor's JPEG behind forever.
 * `Paths.document` is not swept by anything (that is the point of storing there,
 * see the module header), so nothing else would ever reclaim them.
 *
 * `liveKeys` is the set of keys the local `spray_walls` rows currently name; the
 * caller reads it from SQLite, because this module does not get to run queries.
 * An unrecognised `.part` goes too: a partial download is by definition not a
 * usable photo, and one left by a killed process is never resumed.
 *
 * Skipped entirely when `liveKeys` is empty — an empty set is far more likely to
 * mean "the caller could not read the rows" than "this device has no walls", and
 * the failure mode of guessing wrong is deleting every photo the device holds.
 * Sign-out's deliberate wipe is `clearStoredSprayPhotos`, which says so.
 */
export function pruneStoredSprayPhotos(liveKeys: Iterable<string>): number {
  const keepNames = new Set<string>();
  for (const key of liveKeys) {
    keepNames.add(sprayPhotoStoreFileName(key));
  }
  if (keepNames.size === 0) {
    return 0;
  }

  // A download still streaming for a key no wall names any more must not move
  // its body into place after this walk has reclaimed the key.
  for (const { photoKey } of downloadsInFlight.values()) {
    if (!keepNames.has(sprayPhotoStoreFileName(photoKey))) {
      keyGenerations.set(photoKey, (keyGenerations.get(photoKey) ?? 0) + 1);
    }
  }

  let deleted = 0;
  try {
    const directory = storeDirectory();
    if (!directory.exists) {
      return 0;
    }
    for (const entry of directory.list()) {
      const name = entry.name;
      // A `.part` is never a photo, so it is judged on the key it belongs to
      // rather than on its own name.
      const isPartial = name.endsWith('.part');
      const keyName = isPartial ? name.slice(0, -'.part'.length) : name;
      if (!isPartial && keepNames.has(keyName)) {
        continue;
      }
      // A `.part` for a live key is a download that may be in flight right now.
      if (isPartial) {
        // writeGeneration appends nonce + four counters. Parse that suffix once
        // so a directory walk never scans every live key for every partial.
        const generatedKeyName = /^(.*)-[a-z0-9]+-\d+-\d+-\d+-\d+$/.exec(keyName)?.[1];
        if (keepNames.has(keyName) || (generatedKeyName != null && keepNames.has(generatedKeyName))) {
          continue;
        }
      }
      try {
        deleteEpoch += 1;
        entry.delete();
        deleted += 1;
      } catch {
        // Next prune gets it.
      }
    }
  } catch {
    // An unreadable directory is nothing to reclaim, never a throw.
  }
  return deleted;
}

/**
 * Delete every stored wall photo.
 *
 * Called on sign-out, next to the `spray_walls` row wipe. A wall photo is
 * private to the climber who could see the wall, so leaving one behind on a
 * shared phone would keep a picture of a stranger's garage decodable by the next
 * account — and it would still be there after the rows that name it are gone.
 */
export function clearStoredSprayPhotos(): void {
  storeGeneration += 1;
  deleteEpoch += 1;
  keyGenerations.clear();
  try {
    const directory = storeDirectory();
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    // Best-effort, exactly like the row wipe it accompanies: a directory we
    // cannot delete must not fail sign-out.
  }
}
