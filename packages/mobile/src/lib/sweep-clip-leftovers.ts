import { deleteCacheDirEntries, walkCacheDir } from './cache-dir-io';
import { measureFreedBytes, planStaleArtifactSweep } from './cache-sweep-plan';

/** Where `modules/video-cut` writes its videos, and its pictures of stickers. */
const CLIP_FOLDERS = ['video-cut', 'view-snapshot'] as const;
/** By then Instagram has long read a clip it was handed right before the app was closed. */
const LEFTOVER_AFTER_MS = 60 * 60 * 1000;

/**
 * Whoever makes a clip or a picture deletes it, but an app that is killed in between never gets to. One
 * clip can be tens of megabytes. For the launch only: later on, an old file may still be on the screen.
 * Returns the bytes it freed.
 */
export async function sweepClipLeftovers(): Promise<number> {
  let freedBytes = 0;
  for (const folder of CLIP_FOLDERS) {
    const walk = await walkCacheDir(folder);
    if (walk) {
      const { entries } = walk;
      const { deleteNames } = planStaleArtifactSweep({ entries, nowMs: Date.now(), maxAgeMs: LEFTOVER_AFTER_MS });
      const deletedNames = deleteCacheDirEntries(folder, deleteNames);
      freedBytes += measureFreedBytes({ entries, deletedNames, countableNames: deleteNames });
    }
  }
  return freedBytes;
}
