import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { displayedTotals, rungFor } from '@boardsesh/contribution-points';
import { contributionPoints, contributionTotals } from '@boardsesh/db/schema';
import type { ContributionStanding } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { historyPeriodStart, MONTH_KINDS } from './history-groups';
import { loadPublicContributionStanding } from './public-standing';
import { countedReferralSignups } from './referral-floor';

/** The current UTC month's first instant, in database server time. */
const monthStart = sql`date_trunc('month', now(), 'UTC')`;

const NO_TOTALS = { lifetimePoints: 0, climbingPoints: 0, settingPoints: 0, helpPoints: 0, communityPoints: 0 };

/**
 * The signed-in climber's standing (#8409): the totals the worker keeps in
 * `contribution_totals`, "points this month" as a range read over their live
 * rows, and the rung from the shared ladder. "This month" files rows by their
 * history period, as the history's month sections do: an active week counts in
 * the month of its ISO Monday, so a week that began last month counts there
 * even when its row was earned this month. The month counts the kinds the
 * month sections show (`MONTH_KINDS`), so it never holds invite points: those
 * sit in the lifetime "All time" groups, and a month total that moved when an
 * invitee activated would date them (referral-integration.md 9, decision 7).
 * The totals go through the referral display floor (`displayedTotals`,
 * science-alignment 4.4): below 5 counted signups community points are left
 * out of the total, the split and so the rung, because a visible +10 would
 * reveal one invitee's activity. The ledger still holds them.
 * `shownOnProfile` says whether another climber's profile shows this rung
 * (`public-standing.ts`, read as a signed-out visitor would).
 */
export async function readContributionStanding(userId: string): Promise<ContributionStanding> {
  const [countedSignups, [stored], [month], shownOnProfile] = await Promise.all([
    countedReferralSignups(userId),
    db
      .select({
        lifetimePoints: contributionTotals.lifetimePoints,
        climbingPoints: contributionTotals.climbingPoints,
        settingPoints: contributionTotals.settingPoints,
        helpPoints: contributionTotals.helpPoints,
        communityPoints: contributionTotals.communityPoints,
      })
      .from(contributionTotals)
      .where(eq(contributionTotals.userId, userId))
      .limit(1),
    db
      .select({ points: sql<number>`COALESCE(SUM(${contributionPoints.points}), 0)::int` })
      .from(contributionPoints)
      .where(
        and(
          eq(contributionPoints.userId, userId),
          isNull(contributionPoints.revokedAt),
          // The first condition keeps the read on the `(user_id, earned_at)` index;
          // a period never starts after its row's `earned_at`.
          gte(contributionPoints.earnedAt, monthStart),
          gte(historyPeriodStart, monthStart),
          inArray(contributionPoints.kind, MONTH_KINDS),
        ),
      ),
    // Read as a signed-out visitor would: the same public rules, leaving out
    // any one viewer's own flag.
    loadPublicContributionStanding(null, userId).then((standing) => standing !== null),
  ]);

  const totals = displayedTotals(stored ?? NO_TOTALS, countedSignups);
  const rung = rungFor(totals.lifetimePoints);
  return {
    ...totals,
    pointsThisMonth: month?.points ?? 0,
    rung: rung.rung,
    rungFloor: rung.floor,
    nextRungAt: rung.next,
    shownOnProfile,
  };
}
