import { useFeatureFlag } from './feature-flags-context';

// The queue's rollout flags (docs/product/current-climb-outside-queue.md), re-exported from feature-flags-provider.tsx.

/**
 * F3 now-slot mode (#6666, docs/product/current-climb-outside-queue.md section 8). A
 * POSITIVE flag read `=== true`: unresolved or off is legacy mode, with today's
 * GraphQL documents and today's reducer, so it is a kill switch for every
 * failure the Now slot can cause. In a session it is not enough on its own: the
 * per-connect server probe must also say the backend serves the fields.
 */
export function useQueueNowSlotEnabled(): boolean {
  return useFeatureFlag('queue-now-slot') === true;
}

/**
 * The #4979 hold (docs/product/current-climb-outside-queue.md, section 6): after 4 h
 * with the same climb on the wall, connecting a board does not light it. A KILL
 * switch read `!== true`, so unresolved means the hold is on: a positive flag
 * would read off for the first frames of a cold open, which is exactly when the
 * auto-sender lights the restored climb.
 */
export function useStaleCurrentHoldEnabled(): boolean {
  return useFeatureFlag('stale-current-hold-kill') !== true;
}
