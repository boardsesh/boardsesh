import { createContext, type RefObject } from 'react';

/** What a hold plays at until they have picked a slow speed of their own. */
export const FIRST_SLOW = 0.5;

/**
 * The slow speed they picked last, for all videos of one visit to the player, as with the sound. `VideoPager` has
 * it. It is a ref, so nothing is drawn again when it changes. Null for a page on its own, which keeps one itself.
 */
export const SlowSpeedContext = createContext<RefObject<number> | null>(null);
