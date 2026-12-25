import { cardOf, drawnLength, toPostInput, trimLength, type VideoEdit } from '@boardsesh/video-edit';

/** Meta's limits for a video that another app hands to Reels. */
const SHORTEST_REEL_MS = 3_000;
/** A cut of three seconds can measure a frame less. */
const SHORT_BY_A_FRAME_MS = 50;
const LONGEST_REEL_MS = 60_000;
export const isTooLongForReels = (ms: number): boolean => ms > LONGEST_REEL_MS;
/** On iPhone the whole file goes through the clipboard, and Meta asks for less than this. */
const IPHONE_LARGEST_BYTES = 50 * 1024 * 1024;

export type ReelPlan = {
  /** Make a copy of just the part that was kept. */
  cut: boolean;
  /** What Instagram gets that the climber left out, because this version of the app can't cut. */
  extra: 'none' | 'whole' | 'sound' | 'whole-with-sound';
  /** `too-long-with-board` is only over it because the board goes before the video. */
  fit: 'ok' | 'too-short' | 'too-long' | 'too-long-with-board';
};

/** Whether this phone, and this version of the app, can open Reels with a video. */
export type ReelState = 'checking' | 'no-instagram' | 'old-app' | 'ready';
export type ReelObstacle = Exclude<ReelState, 'ready'> | Exclude<ReelPlan['fit'], 'ok'>;

/** Why this video can't go to Reels from here, or null when it can. Both steps of posting go by this. */
export function reelObstacle(state: ReelState, { fit }: Pick<ReelPlan, 'fit'>): ReelObstacle | null {
  if (state !== 'ready') {
    return state;
  }
  return fit === 'ok' ? null : fit;
}

type Picked = {
  edit: VideoEdit;
  clipMs: number;
  bytes: number;
  /** Stickers, text or a layout are drawn into the copy, so there is always a copy. */
  isDrawn?: boolean;
};

/** What Instagram gets for this video on this phone, and whether it takes it. */
export function reelPlan(
  { edit, clipMs, bytes, isDrawn = false }: Picked,
  { canCut, isIphone }: { canCut: boolean; isIphone: boolean },
): ReelPlan {
  const { trimEndMs, muted } = toPostInput(edit, clipMs);
  const isTrimmed = trimEndMs !== null;
  const cut = canCut && (isDrawn || isTrimmed || muted || (isIphone && bytes >= IPHONE_LARGEST_BYTES));
  const keptMs = isDrawn ? drawnLength(edit) : trimLength(edit);
  const sentMs = cut ? keptMs : clipMs;
  const fit = () => {
    if (sentMs < SHORTEST_REEL_MS - SHORT_BY_A_FRAME_MS) {
      return 'too-short';
    }
    if (!isTooLongForReels(sentMs)) {
      return 'ok';
    }
    return cut && isDrawn && cardOf(edit) ? 'too-long-with-board' : 'too-long';
  };
  const extra = () => {
    if (cut || !(isTrimmed || muted)) {
      return 'none';
    }
    if (!isTrimmed) {
      return 'sound';
    }
    return muted ? 'whole-with-sound' : 'whole';
  };
  return { cut, extra: extra(), fit: fit() };
}
