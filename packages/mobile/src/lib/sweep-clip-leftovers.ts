import { deleteCacheDirEntries, listCacheFolders, walkCacheDir } from './cache-dir-io';
import { measureFreedBytes, planStaleArtifactSweep, type CacheDirEntry } from './cache-sweep-plan';
import { hasPickedVideos } from './picked-videos';

/** Where `modules/video-cut` writes its videos and its pictures of stickers, and `video-intake` its stills. */
const CLIP_FOLDERS = ['video-cut', 'view-snapshot', 'VideoStills'] as const;
/** Where `modules/video-intake` puts picked videos, in a folder per import. */
const INTAKE_FOLDER = 'VideoIntake';
/** Where the phone's picker puts its copies. Photos for other screens lie there too, and stay. */
const PICKER_FOLDER = 'ImagePicker';
/** Where `temporary-share-image.ts` puts whole videos for Instagram, and downloads. All of it is ours. */
const SHARED_FOLDER = 'boardsesh-reel-clips';
const isVideo = ({ name }: CacheDirEntry) => /\.(mov|mp4|m4v)$/i.test(name);
/** By then Instagram has long read a clip it was handed right before the app was closed. */
const LEFTOVER_AFTER_MS = 60 * 60 * 1000;

async function sweepFolder(folder: string, isOurs: (entry: CacheDirEntry) => boolean = () => true): Promise<number> {
  const walk = await walkCacheDir(folder);
  if (!walk) {
    return 0;
  }
  const entries = walk.entries.filter(isOurs);
  const { deleteNames } = planStaleArtifactSweep({ entries, nowMs: Date.now(), maxAgeMs: LEFTOVER_AFTER_MS });
  const deletedNames = deleteCacheDirEntries(folder, deleteNames);
  return measureFreedBytes({ entries, deletedNames, countableNames: deleteNames });
}

/**
 * Whoever makes a clip or a picture deletes it, and so does the screen of a picked video. An app that is
 * killed in between never gets to. A clip can be tens of megabytes, and a picked video several gigabytes.
 * For the launch only: later on, an old file may still be on the screen. Returns the bytes it freed.
 */
export async function sweepClipLeftovers(): Promise<number> {
  let freedBytes = 0;
  for (const folder of CLIP_FOLDERS) {
    freedBytes += await sweepFolder(folder);
  }
  // No screen gets its picked video back after a restart, so these are all left over, until one is picked.
  // From then on the age says nothing: an iPhone's copy can keep the date on which it was filmed.
  freedBytes += await sweepFolder(PICKER_FOLDER, (entry) => isVideo(entry) && !hasPickedVideos());
  for (const folder of listCacheFolders(INTAKE_FOLDER)) {
    freedBytes += await sweepFolder(folder, () => !hasPickedVideos());
  }
  // The same goes here: a video picked for a sticker is moved to this folder, and keeps its date.
  freedBytes += await sweepFolder(SHARED_FOLDER, () => !hasPickedVideos());
  return freedBytes;
}
