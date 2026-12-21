import { createSystemServerFlag, type FlagEnvironment } from './system-server-flag';

/**
 * The `gym-comps` server flag (docs/product/gym-comps.md,
 * docs/operations/feature-flags.md): the switch for gym competitions. While it
 * is off every comp read answers null or an empty list and every comp write is
 * refused, so turning it off hides comps everywhere at once.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:gym-comps`: turn it on with a plain 100% release condition.
 * `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment. It fails
 * closed: no PostHog key, no answer or a flag PostHog does not have all read as
 * off. How it resolves is `createSystemServerFlag` in system-server-flag.ts.
 */

export const GYM_COMPS_FLAG = 'gym-comps';

const gymCompsFlag = createSystemServerFlag({
  flagKey: GYM_COMPS_FLAG,
  logLabel: 'GymComps',
  outageConsequence: 'comps read as absent and refuse writes until it answers',
});

/** Whether comps are on. Awaits PostHog (at most 1.5 s) when the cached answer is stale. Never throws. */
export function isGymCompsEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
  return gymCompsFlag.isEnabled(environment);
}

export function __resetGymCompsFlagForTests(): void {
  gymCompsFlag.resetForTests();
}
