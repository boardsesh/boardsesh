import { toPostInput, trimLength, type VideoEdit } from '@boardsesh/video-edit';

/** Meta's limits for a video that another app hands to Reels. */
const SHORTEST_REEL_MS = 3_000;
const LONGEST_REEL_MS = 60_000;
/** On iPhone the whole file goes through the clipboard, and Meta asks for less than this. */
const IPHONE_LARGEST_BYTES = 50 * 1024 * 1024;

export type ReelPlan = {
  /** Make a copy of just the part that was kept. */
  cut: boolean;
  /** What Instagram gets that the climber left out, because this version of the app can't cut. */
  extra: 'none' | 'whole' | 'sound' | 'whole-with-sound';
  fit: 'ok' | 'too-short' | 'too-long';
};

export const isLongEnoughForReels = (ms: number) => ms >= SHORTEST_REEL_MS;

type Picked = { edit: VideoEdit; clipMs: number; bytes: number };

/** What Instagram gets for this video on this phone, and whether it takes it. */
export function reelPlan(
  { edit, clipMs, bytes }: Picked,
  { canCut, isIphone }: { canCut: boolean; isIphone: boolean },
): ReelPlan {
  const { trimEndMs, muted } = toPostInput(edit, clipMs);
  const isTrimmed = trimEndMs !== null;
  const cut = canCut && (isTrimmed || muted || (isIphone && bytes >= IPHONE_LARGEST_BYTES));
  const sentMs = cut ? trimLength(edit) : clipMs;
  const fit = () => {
    if (!isLongEnoughForReels(sentMs)) {
      return 'too-short';
    }
    return sentMs > LONGEST_REEL_MS ? 'too-long' : 'ok';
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
