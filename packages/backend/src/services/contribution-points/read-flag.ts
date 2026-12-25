import { createSystemServerFlag, type FlagEnvironment } from '../system-server-flag';

/**
 * The `contribution-points` server flag (#8409;
 * docs/operations/feature-flags.md): the switch for reading the ledger. While
 * it is off, `myContributionStanding` and `myContributionHistory` answer null,
 * as if the feature did not exist. It gates reads only: the worker keeps
 * filling the ledger (shadow writes), and `CONTRIBUTION_POINTS_WRITES=off`
 * (flag.ts) is the separate switch for that.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:contribution-points`. PostHog holds one flag for this key: during
 * QA its condition lists that id plus the testers' user ids; at launch it
 * becomes a plain 100% condition. The app's drawer row (#8409 PR 7, not
 * shipped yet) will read the same flag per person, so a 100% condition
 * before launch would open it to every climber. `FEATURE_FLAG_OVERRIDES`
 * decides it on or off in every environment. It fails closed, and only a
 * boolean `true` opens it.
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
