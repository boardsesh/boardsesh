/**
 * `myContributionStanding` against the real test Postgres (#8409): the four
 * category totals, "points this month" and the rung, all through the referral
 * display floor (science-alignment 4.4): below 5 counted signups community
 * points are left out of the total, the split and the rung, and from 5 they
 * show. Nothing is revoked either way. "This month" never holds invite points:
 * they sit in the lifetime groups, so the month heading adds up to its rows.
 * Both reads answer null to a climber the flag is off for.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import {
  isoWeekMonday,
  REFERRAL_DISPLAY_FLOOR,
  RUNG_FLOORS,
  rungFor,
  utcMonth,
  utcMonthStart,
} from '@boardsesh/contribution-points';
import { contributionTotals } from '@boardsesh/db/schema';

const referrals = vi.hoisted(() => ({ countedSignups: 0 }));
vi.mock('../referral-floor', () => ({
  countedReferralSignups: async () => referrals.countedSignups,
  countedReferralSignupsByUser: async (userIds: readonly string[]) =>
    new Map(userIds.map((userId) => [userId, referrals.countedSignups])),
}));

import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import { __resetContributionPointsFlagForTests } from '../../../../services/contribution-points/read-flag';
import { contributionQueries } from '../queries';
import {
  clearReadFixtures,
  contextFor,
  EARNER,
  insertLedgerRows,
  NEW_CLIMBER,
  READABLE_CLIMBS,
  removeReadFixtures,
  seedReadAccountsAndClimbs,
  type SeedRow,
} from './ledger-seed';

const [CLIMB_A, CLIMB_B] = READABLE_CLIMBS;
const OCT_30 = new Date('2026-10-30T12:00:00Z');

/** The community points straddle this rung floor, whatever the ladder is retuned to. */
const CROSSED_FLOOR = RUNG_FLOORS[3];
const COMMUNITY_POINTS = 20;
const STORED_TOTALS = {
  lifetimePoints: CROSSED_FLOOR + COMMUNITY_POINTS / 2,
  climbingPoints: CROSSED_FLOOR - COMMUNITY_POINTS / 2 - 10,
  settingPoints: 6,
  helpPoints: 4,
  communityPoints: COMMUNITY_POINTS,
};
const rungFields = (lifetimePoints: number) => {
  const standing = rungFor(lifetimePoints);
  return { rung: standing.rung, rungFloor: standing.floor, nextRungAt: standing.next };
};

const standingOf = (userId: string) =>
  contributionQueries.myContributionStanding(undefined, undefined, contextFor(userId));

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedReadAccountsAndClimbs();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  referrals.countedSignups = 0;
  await seedReadAccountsAndClimbs();
  await clearReadFixtures();
  await db.delete(contributionTotals).where(inArray(contributionTotals.userId, [EARNER, NEW_CLIMBER]));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.delete(contributionTotals).where(eq(contributionTotals.userId, EARNER));
  await removeReadFixtures();
});

describe('myContributionStanding', () => {
  it('splits the four categories, places the total on the rung ladder, and hides invites below 5 signups', async () => {
    await db.insert(contributionTotals).values({ userId: EARNER, ...STORED_TOTALS });
    const justNow = new Date(Date.now() - 60_000);
    const seeds: SeedRow[] = [
      { kind: 'climb_first_send', climbUuid: CLIMB_A, earnedAt: justNow, points: 5 },
      { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: justNow, points: 3 },
      { kind: 'help_rating_quality', climbUuid: CLIMB_B, earnedAt: justNow, points: 2 },
      { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: justNow, points: 3, revokeReason: 'corrected' },
      { kind: 'community_referral_activation', climbUuid: null, earnedAt: justNow, points: 10 },
      { kind: 'setting_later', climbUuid: CLIMB_B, earnedAt: OCT_30, points: 1 },
    ];
    await insertLedgerRows(seeds);
    // Invite points never count in the month, above the floor or below it.
    const livePointsThisMonth = seeds
      .filter((seed) => !seed.revokeReason && utcMonth(seed.earnedAt) === utcMonth(new Date()))
      .filter((seed) => !seed.kind.startsWith('community_'))
      .reduce((sum, seed) => sum + (seed.points ?? 2), 0);

    const withoutCommunity = STORED_TOTALS.lifetimePoints - COMMUNITY_POINTS;
    // The fixture's point: hiding the invites moves the climber down a rung.
    expect(rungFor(withoutCommunity).rung).not.toBe(rungFor(STORED_TOTALS.lifetimePoints).rung);

    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR - 1;
    expect(await standingOf(EARNER)).toEqual({
      ...STORED_TOTALS,
      lifetimePoints: withoutCommunity,
      communityPoints: 0,
      pointsThisMonth: livePointsThisMonth,
      ...rungFields(withoutCommunity),
      shownOnProfile: false,
    });

    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR;
    const standing = await standingOf(EARNER);
    expect(standing).toEqual({
      ...STORED_TOTALS,
      pointsThisMonth: livePointsThisMonth,
      ...rungFields(STORED_TOTALS.lifetimePoints),
      shownOnProfile: false,
    });
    // The app titles this month with `pointsThisMonth` over this month's
    // groups and the invites under All time: the heading adds up to its rows.
    const history = await contributionQueries.myContributionHistory(undefined, { first: 50 }, contextFor(EARNER));
    const groups = history?.groups ?? [];
    const monthRowPoints = groups
      .filter((group) => !group.revoked && group.period.startsWith(utcMonth(new Date())))
      .reduce((sum, group) => sum + group.points, 0);
    expect(standing?.pointsThisMonth).toBe(monthRowPoints);
    expect(groups.filter((group) => group.period === 'all').map((group) => group.points)).toEqual([10]);
  });

  it('counts an active week in the month of its Monday, as the history files it', async () => {
    const now = new Date();
    const monthStart = utcMonthStart(utcMonth(now));
    // Earned on the 1st: its week began last month unless the 1st is a Monday.
    const weekRow: SeedRow = {
      kind: 'climb_participation',
      climbUuid: CLIMB_A,
      earnedAt: monthStart,
      points: 5,
      factAngle: 40,
    };
    const sendRow: SeedRow = { kind: 'climb_first_send', climbUuid: CLIMB_B, earnedAt: now, points: 7 };
    await insertLedgerRows([weekRow, sendRow]);
    const weekCountsThisMonth = utcMonth(isoWeekMonday(monthStart)) === utcMonth(now);

    const standing = await standingOf(EARNER);
    expect(standing?.pointsThisMonth).toBe(7 + (weekCountsThisMonth ? 5 : 0));

    const history = await contributionQueries.myContributionHistory(undefined, { first: 50 }, contextFor(EARNER));
    const historyMonthPoints = (history?.groups ?? [])
      .filter((group) => !group.revoked && group.period.startsWith(utcMonth(now)))
      .reduce((sum, group) => sum + group.points, 0);
    expect(history?.hasMore).toBe(false);
    expect(standing?.pointsThisMonth).toBe(historyMonthPoints);
  });

  it('answers null to a climber outside the QA tester list while the service-wide answer is on', async () => {
    // PostHog as it answers during QA: on for the service id and the testers only.
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', '');
    __resetContributionPointsFlagForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: URL | string, init: { body: string }) => {
        const distinctId: string = JSON.parse(init.body).distinct_id;
        const enabled = distinctId === 'system:contribution-points' || distinctId === EARNER;
        return { ok: true, json: async () => ({ flags: { 'contribution-points': { enabled } } }) };
      }),
    );
    try {
      await insertLedgerRows([{ kind: 'climb_first_send', climbUuid: CLIMB_A, earnedAt: new Date(), points: 5 }]);
      expect(await standingOf(NEW_CLIMBER)).toBeNull();
      expect(
        await contributionQueries.myContributionHistory(undefined, { first: 50 }, contextFor(NEW_CLIMBER)),
      ).toBeNull();
      expect(await standingOf(EARNER)).toMatchObject({ pointsThisMonth: 5 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('has no rung below the first floor, and reads zeros for a climber with no totals row', async () => {
    expect(await standingOf(NEW_CLIMBER)).toEqual({
      lifetimePoints: 0,
      climbingPoints: 0,
      settingPoints: 0,
      helpPoints: 0,
      communityPoints: 0,
      pointsThisMonth: 0,
      rung: null,
      rungFloor: null,
      nextRungAt: RUNG_FLOORS[0],
      shownOnProfile: false,
    });
  });
});
