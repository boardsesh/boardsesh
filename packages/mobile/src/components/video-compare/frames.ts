/** One frame of most phone videos. */
export const FRAME_SECONDS = 1 / 30;

/** Steps shorter than this don't show, on the clock or in the picture. Slow motion has four times as many frames. */
const MOST_FRAMES = 60;

/** How long one frame of this video lasts. Not every file says so. */
export function frameSecondsOf(player: { videoTrack?: { frameRate: number | null } | null }): number {
  const rate = player.videoTrack?.frameRate ?? 0;
  return rate >= 10 ? 1 / Math.min(MOST_FRAMES, rate) : FRAME_SECONDS;
}

/**
 * The middle of the frame that is on screen at a moment. Stopping there changes
 * nothing to see, and a rounding error can't land on the frame before. Android
 * shows the frame that starts next, in both videos alike.
 */
export function onFrame(at: number, frame: number): number {
  'worklet';
  return (Math.floor(at / frame + 0.0001) + 0.5) * frame;
}

/** The last moment to stop a video on. Seeking to the very end shows nothing on some phones. */
export const lastFrameOf = (seconds: number) => Math.max(0, seconds - FRAME_SECONDS);
