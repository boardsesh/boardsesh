import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import type { VideoTrim } from '@boardsesh/video-edit';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { readLocalVideo } from '../attempts/read-local-video';
import { showsClimbTitle, titleToCheck } from './visible-climb-name';

const MAX_SIDE = 1280;

export function postTitleReader(name: string) {
  const key = titleToCheck(name);
  if (!key) {
    return null;
  }
  try {
    // Installed builds may have the picker but lack recognition.
    const intake = require('../../../modules/video-intake/src') as typeof import('../../../modules/video-intake/src');
    const read = intake.readFrameWords;
    return read ? async (still: VideoThumbnail) => showsClimbTitle(key, await read(still)) : null;
  } catch {
    return null;
  }
}

type Reader = NonNullable<ReturnType<typeof postTitleReader>>;

/** Later edits to the ending don't change either sampled moment. */
export function titleWindowEnd({ startMs, endMs }: VideoTrim) {
  return Math.min(endMs, startMs + 2000);
}

/** Use only the trim that would go up. A caption can fade in just after the first frame. */
export async function readPostTitle(player: VideoPlayer, trim: VideoTrim, inspect: Reader, signal: AbortSignal) {
  const { startMs } = trim;
  const endMs = titleWindowEnd(trim);
  if (!(startMs >= 0 && endMs > startMs && Number.isFinite(trim.endMs))) {
    return false;
  }
  const later = (startMs + endMs) / 2;
  for (const ms of [startMs, later]) {
    if (signal.aborted) {
      return false;
    }
    let frame: VideoThumbnail | undefined;
    try {
      [frame] = await player.generateThumbnailsAsync([ms / 1000], { maxWidth: MAX_SIDE, maxHeight: MAX_SIDE });
      if (!frame || signal.aborted) {
        continue;
      }
      // A seek can land on a neighbouring frame, including just before the trim.
      const decoded = frame.actualTime;
      if (Number.isFinite(decoded) && (decoded < startMs / 1000 || decoded >= endMs / 1000)) {
        continue;
      }
      if (frame.width > 0 && frame.height > 0 && Math.max(frame.width, frame.height) <= MAX_SIDE) {
        if (await inspect(frame)) {
          return !signal.aborted;
        }
      }
    } catch {
      // An empty first frame or unavailable reader must never prevent posting.
      // Native error messages can contain a private path. Keep them local.
    } finally {
      frame?.release();
    }
  }
  return false;
}

// Up to four checks run together. Allow just one extra video player at a
// time, including while a prior, cancelled thumbnail request finishes.
let previous = Promise.resolve();
export function checkSavedTitle(archive: Archive, clip: Attempt, inspect: Reader, signal: AbortSignal) {
  const check = previous
    .then(async () => {
      if (signal.aborted || !archive.current()) {
        return false;
      }
      const { openForStill } = await import('../climb-videos/video-still');
      const { localVideo } = await import('../climb-videos/local-video');
      const source = { key: clip.id, id: clip.id, archive };
      const seen = await readLocalVideo(source, signal, async (uri) => {
        if (!localVideo(uri)) {
          return false;
        }
        return openForStill(uri, (player) => readPostTitle(player, clip, inspect, signal), signal);
      });
      return !signal.aborted && archive.current() && !!seen;
    })
    .catch(() => false);
  previous = check.then(() => {});
  return check;
}
