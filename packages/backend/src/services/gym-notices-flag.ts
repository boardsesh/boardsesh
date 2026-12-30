import { createSystemServerFlag } from './system-server-flag';

/**
 * The `gym-notices` server flag (docs/product/gym-notices.md,
 * docs/operations/feature-flags.md). While it is off no notice shows anywhere
 * and none can be posted, taken down or reported. The admins' queue stays open.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:gym-notices`: turn it on with a plain 100% release condition.
 * `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment. It fails
 * closed. How it resolves is `createSystemServerFlag` in system-server-flag.ts.
 */
const gymNoticesFlag = createSystemServerFlag({
  flagKey: 'gym-notices',
  logLabel: 'GymNotices',
  outageConsequence: 'gym notices stay hidden and refuse writes until it answers',
});

/** Awaits PostHog (at most 1.5 s) when the cached answer is stale. Never throws. */
export const isGymNoticesEnabled = (): Promise<boolean> => gymNoticesFlag.isEnabled();

/** For the reads: the override or the cached answer, never a wait. Off when there is no answer yet. */
export const gymNoticesEnabledNow = (): boolean => gymNoticesFlag.enabledNow();

/** Read the first answer (at most 1.5 s) and keep it fresh. Boot awaits it. Returns the stop function. */
export const startGymNoticesFlagRefresh = (): Promise<() => void> => gymNoticesFlag.startRefresh();

export const resetGymNoticesFlagForTests = (): void => gymNoticesFlag.resetForTests();
