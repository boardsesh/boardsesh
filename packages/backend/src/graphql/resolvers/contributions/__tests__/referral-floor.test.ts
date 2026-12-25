/**
 * The referral display floor through the real `getCounts` (#8409 PR 8,
 * `referral-integration.md` 9 and 11.2), on the test Postgres: counted
 * signups are non-excluded `referrals` rows, nothing is mocked.
 *
 * - At 4 counted signups community points are hidden from the standing and
 *   the history; at 5 they show; an exclusion back to 4 hides them again with
 *   nothing revoked.
 * - The history never dates an invite: at 6 lifetime signups with exactly one
 *   in March it shows only the lifetime "All time" groups, and no March
 *   referral group.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { contributionPoints, contributionTotals, referrals, users } from '@boardsesh/db/schema';
import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import { __resetContributionPointsFlagForTests } from '../../../../services/contribution-points/read-flag';
import { contributionQueries } from '../queries';
import {
  clearReadFixtures,
  contextFor,
  EARNER,
  insertLedgerRows,
  removeReadFixtures,
  seedReadAccountsAndClimbs,
  type SeedRow,
} from './ledger-seed';

const INVITEES = Array.from({ length: 6 }, (_, index) => `cp-read-invitee-${index + 1}`);
const DAY_MS = 24 * 60 * 60 * 1000;
const COMMUNITY_POINTS = 40;
const STORED = { lifetimePoints: 140, climbingPoints: 100, settingPoints: 0, helpPoints: 0 };

/** Signups in January, or the last one in March when asked. */
function signupOf(index: number, marchLast: boolean): Date {
  return marchLast && index === INVITEES.length - 1
    ? new Date('2026-03-10T09:00:00Z')
    : new Date(Date.UTC(2026, 0, 5 + index, 9));
}

async function invite(count: number, marchLast = false): Promise<void> {
  await db.insert(referrals).values(
    INVITEES.slice(0, count).map((userId, index) => ({
      userId,
      referrerId: EARNER,
      signedUpAt: signupOf(index, marchLast),
      activatedAt: signupOf(index, marchLast),
      checkAfter: null,
    })),
  );
}

/** The first four invitees' activation rows (10 each) and one retention row, as the worker writes them. */
async function creditInvites(marchLast = false): Promise<void> {
  const seeds: SeedRow[] = INVITEES.slice(0, 4).map((sourceId, index) => ({
    kind: 'community_referral_activation',
    climbUuid: null,
    earnedAt: new Date(signupOf(index, marchLast).getTime() + 7 * DAY_MS),
    sourceId,
    points: 10,
  }));
  if (marchLast) {
    const march = signupOf(INVITEES.length - 1, true);
    seeds[3] = { ...seeds[3], sourceId: INVITEES[5], earnedAt: new Date(march.getTime() + 7 * DAY_MS) };
  }
  await insertLedgerRows(seeds);
  await db
    .insert(contributionTotals)
    .values({ userId: EARNER, ...STORED, communityPoints: COMMUNITY_POINTS })
    .onConflictDoNothing();
}

const standingOf = async () => {
  const standing = await contributionQueries.myContributionStanding(undefined, undefined, contextFor(EARNER));
  if (!standing) {
    throw new Error('expected a standing');
  }
  return standing;
};

const historyOf = async () => {
  const page = await contributionQueries.myContributionHistory(undefined, { first: 50 }, contextFor(EARNER));
  if (!page) {
    throw new Error('expected a history page');
  }
  return page.groups;
};

const liveRows = () =>
  db
    .select({ id: contributionPoints.id })
    .from(contributionPoints)
    .where(and(eq(contributionPoints.userId, EARNER), isNull(contributionPoints.revokedAt)));

async function clearInvites(): Promise<void> {
  await db.delete(users).where(inArray(users.id, INVITEES));
  await db.delete(contributionTotals).where(eq(contributionTotals.userId, EARNER));
}

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedReadAccountsAndClimbs();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  await seedReadAccountsAndClimbs();
  await clearReadFixtures();
  await clearInvites();
  await db.insert(users).values(INVITEES.map((id) => ({ id, email: `${id}@test.com`, name: id })));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await clearInvites();
  await removeReadFixtures();
});

describe('the referral display floor reads real counted signups', () => {
  it('hides community points at 4 signups, shows them at 5, and hides them again after an exclusion', async () => {
    await invite(4);
    await creditInvites();
    const hidden = { lifetimePoints: STORED.lifetimePoints - COMMUNITY_POINTS, communityPoints: 0 };
    expect(await standingOf()).toMatchObject(hidden);
    expect(await historyOf()).toEqual([]);

    await db.insert(referrals).values({
      userId: INVITEES[4],
      referrerId: EARNER,
      signedUpAt: signupOf(4, false),
      checkAfter: null,
    });
    expect(await standingOf()).toMatchObject({
      lifetimePoints: STORED.lifetimePoints,
      communityPoints: COMMUNITY_POINTS,
    });
    expect((await historyOf()).map((group) => [group.kind, group.periodKind, group.count, group.points])).toEqual([
      ['referralActivation', 'all', 4, 40],
    ]);

    const before = await liveRows();
    await db.update(referrals).set({ excluded: true }).where(eq(referrals.userId, INVITEES[4]));
    expect(await standingOf()).toMatchObject(hidden);
    expect(await historyOf()).toEqual([]);
    // Hidden, never revoked: every row is still live.
    expect(await liveRows()).toEqual(before);
  });

  it('shows only lifetime groups at 6 signups with one in March, and never a date', async () => {
    await invite(6, true);
    await creditInvites(true);
    const groups = await historyOf();
    expect(groups.map((group) => [group.kind, group.period, group.periodKind])).toEqual([
      ['referralActivation', 'all', 'all'],
    ]);
    expect(groups.some((group) => group.period.startsWith('2026-03'))).toBe(false);
    expect(JSON.stringify(groups)).not.toMatch(/2026-0[1-4]/);
  });
});
