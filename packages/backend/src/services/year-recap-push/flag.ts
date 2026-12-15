import { createSystemServerFlag, type FlagEnvironment } from '../system-server-flag';

/**
 * The `year-recap-push` server flag (docs/product/year-recap-push.md,
 * docs/operations/feature-flags.md): the switch for "Your {year} on the wall is
 * ready". While it is off the sweep reads nothing and queues nothing, and a
 * push already queued is skipped when its turn comes. While PostHog does not
 * answer, a queued push waits and retries instead.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:year-recap-push`: turn it on with a plain 100% release condition.
 * `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment. It fails
 * closed: no PostHog key, no answer or a flag PostHog does not have all read as
 * off, and only a boolean `true` opens it.
 */

export const YEAR_RECAP_PUSH_FLAG = 'year-recap-push';

const yearRecapPushFlag = createSystemServerFlag({
  flagKey: YEAR_RECAP_PUSH_FLAG,
  logLabel: 'YearRecapPush',
  outageConsequence: 'no year recap push is queued or sent until it answers',
  booleanOnly: true,
});

/** Whether the push may be queued and sent. Awaits PostHog (at most 1.5 s) when stale. Never throws. */
export function isYearRecapPushEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
  return yearRecapPushFlag.isEnabled(environment);
}

/**
 * `isYearRecapPushEnabled`, and where the answer came from. The push driver
 * tells a decided off (skip the delivery for good) from no answer at all
 * (`no-answer`: try again later, so a short PostHog outage costs nobody their push).
 */
export function resolveYearRecapPushFlag(environment: FlagEnvironment = process.env) {
  return yearRecapPushFlag.resolve(environment);
}

export function __resetYearRecapPushFlagForTests(): void {
  yearRecapPushFlag.resetForTests();
}
