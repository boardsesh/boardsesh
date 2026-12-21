import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import { ACCOUNT_AGE_GATE_DAYS, rungFor } from '@boardsesh/contribution-points';
import { contributionPoints, contributionTotals, users } from '@boardsesh/db/schema';
import type { ContributionStanding } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { meetsReferralSignupFloor } from './referral-floor';

/**
 * The signed-in climber's standing (plan 5.7): the totals the worker keeps in
 * `contribution_totals`, "points this month" as a range read over their live
 * rows, the rung from the shared ladder, and the day points start for an
 * account younger than 14 days. Community points count only above the
 * 5-signup referral floor (referral-floor.ts), and are then left out of the
 * lifetime total too, so the rung never moves on invites that have not vested.
 */
export async function readContributionStanding(userId: string): Promise<ContributionStanding | null> {
  const [account] = await db
    .select({
      // `users.created_at` is a naive UTC timestamp: compare and format it in UTC.
      pointsStartOn: sql<string>`to_char(${users.createdAt} + make_interval(days => ${ACCOUNT_AGE_GATE_DAYS}), 'YYYY-MM-DD')`,
      ageGateOpen: sql<boolean>`${users.createdAt} + make_interval(days => ${ACCOUNT_AGE_GATE_DAYS}) <= (now() AT TIME ZONE 'UTC')`,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!account) {
    return null;
  }

  const showCommunity = await meetsReferralSignupFloor(userId);
  const [totals] = await db
    .select({
      lifetimePoints: contributionTotals.lifetimePoints,
      settingPoints: contributionTotals.settingPoints,
      helpPoints: contributionTotals.helpPoints,
      communityPoints: contributionTotals.communityPoints,
    })
    .from(contributionTotals)
    .where(eq(contributionTotals.userId, userId))
    .limit(1);
  const [month] = await db
    .select({ points: sql<number>`COALESCE(SUM(${contributionPoints.points}), 0)::int` })
    .from(contributionPoints)
    .where(
      and(
        eq(contributionPoints.userId, userId),
        isNull(contributionPoints.revokedAt),
        gte(contributionPoints.earnedAt, sql`date_trunc('month', now(), 'UTC')`),
        showCommunity ? undefined : ne(contributionPoints.category, 'community'),
      ),
    );

  const settingPoints = totals?.settingPoints ?? 0;
  const helpPoints = totals?.helpPoints ?? 0;
  const communityPoints = showCommunity ? (totals?.communityPoints ?? 0) : 0;
  const lifetimePoints = showCommunity
    ? (totals?.lifetimePoints ?? 0)
    : (totals?.lifetimePoints ?? 0) - (totals?.communityPoints ?? 0);
  const rung = rungFor(lifetimePoints);
  return {
    lifetimePoints,
    settingPoints,
    helpPoints,
    communityPoints,
    pointsThisMonth: month?.points ?? 0,
    rung: rung.rung,
    rungFloor: rung.floor,
    nextRungAt: rung.next,
    pointsStartOn: account.ageGateOpen ? null : account.pointsStartOn,
  };
}
