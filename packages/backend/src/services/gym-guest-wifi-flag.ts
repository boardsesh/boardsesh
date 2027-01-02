import { createSystemServerFlag } from './system-server-flag';

/**
 * The `gym-guest-wifi` server flag (docs/product/gym-guest-wifi.md,
 * docs/operations/feature-flags.md). While it is off nobody reads a gym's guest
 * network or its password and none can be saved. Taking one down stays open.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:gym-guest-wifi`: turn it on with a plain 100% release condition.
 * `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment. It fails
 * closed. How it resolves is `createSystemServerFlag` in system-server-flag.ts.
 */
const gymGuestWifiFlag = createSystemServerFlag({
  flagKey: 'gym-guest-wifi',
  logLabel: 'GymGuestWifi',
  outageConsequence: "gyms' guest Wi-Fi stays hidden and refuses saves until it answers",
});

/** Awaits PostHog (at most 1.5 s) when the cached answer is stale. Never throws. */
export const isGymGuestWifiEnabled = (): Promise<boolean> => gymGuestWifiFlag.isEnabled();

/** For the reads: the override or the cached answer, never a wait. Off when there is no answer yet. */
export const gymGuestWifiEnabledNow = (): boolean => gymGuestWifiFlag.enabledNow();

/** Read the first answer (at most 1.5 s) and keep it fresh. Boot awaits it. Returns the stop function. */
export const startGymGuestWifiFlagRefresh = (): Promise<() => void> => gymGuestWifiFlag.startRefresh();

export const resetGymGuestWifiFlagForTests = (): void => gymGuestWifiFlag.resetForTests();
