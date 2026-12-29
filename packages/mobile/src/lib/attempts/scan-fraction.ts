// How far the check of how videos end is, for the system's card: by the videos read, and by an estimate within one.

import type { ScanNow } from './scan-run';

/** How long one video takes before the run has timed one. A reading is a few seconds to half a minute. */
export const FIRST_VIDEO_MS = 20_000;
/** How far the card goes into one video by its estimate: never to the next whole video, which only a read reaches. */
const WITHIN_VIDEO_CAP = 0.9;

/**
 * How far it is. `withinMs` is the time on the video being read now and `perVideoMs` what one took so far: the card
 * moves within a video too, but stays below the next whole one, so it never goes back when that video is done.
 */
export const scanFraction = ({ checked, total }: ScanNow, withinMs = 0, perVideoMs = FIRST_VIDEO_MS): number => {
  if (total <= 0) {
    return 0;
  }
  const within = checked < total && perVideoMs > 0 ? Math.min(WITHIN_VIDEO_CAP, withinMs / perVideoMs) : 0;
  return Math.min(1, Math.max(0, (checked + Math.max(0, within)) / total));
};
