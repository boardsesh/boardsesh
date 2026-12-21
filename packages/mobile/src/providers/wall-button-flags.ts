import { useFeatureFlag } from './feature-flag-context';

// The wall button's rollout flags, re-exported from feature-flags-provider.tsx.

/**
 * Swipe the wall button left to drive the wall (#7113): the gesture, its
 * chevrons and peek, the "Light every climb" screen-reader action and the board
 * sheet's row. A POSITIVE rollout flag read strictly: unresolved or off is
 * today's button, so the first frames of a cold open never offer a swipe a
 * flag then takes back. Dev builds read it as on unless a tester turns it off
 * on the Feature Flags screen.
 */
export function useWallSwipeToDriveEnabled(): boolean {
  return wallSwipeToDriveOffered(useFeatureFlag('wall-swipe-to-drive'));
}

/**
 * The driving wall button's moving frost: the GPU-drawn lights that breathe
 * and change climbs with the board's swap. A POSITIVE rollout flag read strictly, like
 * `wall-swipe-to-drive`: unresolved or off is today's still frost. Dev builds
 * read it as on unless a tester turns it off.
 */
export function useWallFrostMotionEnabled(): boolean {
  return wallFrostMotionOffered(useFeatureFlag('wall-frost-motion'));
}

/** The rule behind `useWallFrostMotionEnabled`, for tests. */
export function wallFrostMotionOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}

/** The rule behind `useWallSwipeToDriveEnabled`, for tests. */
export function wallSwipeToDriveOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}
