/**
 * `myContributionStanding` against the real test Postgres (#8409): the four
 * category totals, "points this month" and the rung, all through the referral
 * display floor (science-alignment 4.4): below 5 counted signups community
 * points are left out of the total, the split, the month and the rung, and
 * from 5 they show. Nothing is revoked either way.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import { REFERRAL_DISPLAY_FLOOR, RUNG_FLOORS, utcMonth } from '@boardsesh/contribution-points';
import { contributionTotals } from '@boardsesh/db/schema';

const referrals = vi.hoisted(() => ({ countedSignups: 0 }));
vi.mock('../referral-floor', () => ({ countedReferralSignups: async () => referrals.countedSignups }));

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

/** 260 points in all: 240 without the 20 community points. */
const STORED_TOTALS = {
  lifetimePoints: 260,
  climbingPoints: 100,
  settingPoints: 76,
  helpPoints: 64,
  communityPoints: 20,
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
    const livePointsThisMonth = (includeCommunity: boolean) =>
      seeds
        .filter((seed) => !seed.revokeReason && utcMonth(seed.earnedAt) === utcMonth(new Date()))
        .filter((seed) => includeCommunity || !seed.kind.startsWith('community_'))
        .reduce((sum, seed) => sum + (seed.points ?? 2), 0);

    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR - 1;
    expect(await standingOf(EARNER)).toEqual({
      lifetimePoints: 240,
      climbingPoints: 100,
      settingPoints: 76,
      helpPoints: 64,
      communityPoints: 0,
      pointsThisMonth: livePointsThisMonth(false),
      rung: 3,
      rungFloor: RUNG_FLOORS[2],
      nextRungAt: RUNG_FLOORS[3],
    });

    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR;
    expect(await standingOf(EARNER)).toEqual({
      ...STORED_TOTALS,
      pointsThisMonth: livePointsThisMonth(true),
      rung: 4,
      rungFloor: RUNG_FLOORS[3],
      nextRungAt: RUNG_FLOORS[4],
    });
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
    });
  });
});
