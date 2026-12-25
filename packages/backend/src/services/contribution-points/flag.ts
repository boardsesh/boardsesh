/**
 * The contribution points write switch (#8409, plan 5.8). Shadow writes run
 * from the day the worker ships: the ledger fills, and nothing reads it until
 * the `contribution-points` server flag gates the reads.
 *
 * `CONTRIBUTION_POINTS_WRITES=off` stops the worker before it opens a
 * transaction. The cursor stays where it is, so turning writes back on resumes
 * from the first change it has not applied and loses nothing, as long as that
 * is within the change feed's 90-day retention (past it, the worker asks for a
 * full rebuild). Any other value, or none, leaves writes on. Operator notes:
 * docs/product/contribution-points.md.
 */

export const CONTRIBUTION_POINTS_WRITES_ENV = 'CONTRIBUTION_POINTS_WRITES';

export type ContributionEnvironment = Readonly<Record<string, string | undefined>>;

export function areContributionPointWritesEnabled(environment: ContributionEnvironment = process.env): boolean {
  return environment[CONTRIBUTION_POINTS_WRITES_ENV]?.trim().toLowerCase() !== 'off';
}
