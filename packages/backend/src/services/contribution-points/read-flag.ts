import { createSystemServerFlag, type FlagEnvironment } from '../system-server-flag';

/**
 * The `contribution-points` server flag (#8409, plan 5.8;
 * docs/operations/feature-flags.md): the switch for reading the ledger. While
 * it is off, `myContributionStanding` and `myContributionHistory` answer null,
 * as if the feature did not exist. It gates reads only: the worker keeps
 * filling the ledger (shadow writes), and `CONTRIBUTION_POINTS_WRITES=off`
 * (flag.ts) is the separate switch for that.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:contribution-points`: turn it on with a plain 100% release
 * condition. The app's "Your points" drawer row reads a person flag with the
 * same key for testers; with this one off, the screen behind it gets null.
 * `FEATURE_FLAG_OVERRIDES` decides
 * it on or off in every environment. It fails closed, and only a boolean
 * `true` opens it.
 */

export const CONTRIBUTION_POINTS_FLAG = 'contribution-points';

const contributionPointsFlag = createSystemServerFlag({
  flagKey: CONTRIBUTION_POINTS_FLAG,
  logLabel: 'ContributionPoints',
  outageConsequence: 'contribution points read as off (null) until it answers',
  booleanOnly: true,
});

/** Whether the ledger may be read. Awaits PostHog (at most 1.5 s) when stale. Never throws. */
export function isContributionPointsReadEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
  return contributionPointsFlag.isEnabled(environment);
}

export function __resetContributionPointsFlagForTests(): void {
  contributionPointsFlag.resetForTests();
}
