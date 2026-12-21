/**
 * `myContributionHistory` and `myContributionStanding` against the real test
 * Postgres (#8409): the SQL grouping gives exactly what the
 * shared history model gives for the same rows, pages without gaps or
 * repeats, names a climb only when the viewer may read it, hides referral
 * groups below the 5-signup floor (month-only above it), never reads another
 * climber's rows, and answers null with the flag off or signed out.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { buildHistoryGroups, SETTING_SEND_KINDS, utcMonth } from '@boardsesh/contribution-points';
import { boardClimbs, contributionTotals } from '@boardsesh/db/schema';
import type { ContributionHistoryGroup, ContributionHistoryPage } from '@boardsesh/shared-schema/generated';

const referralFloor = vi.hoisted(() => ({ met: false }));
vi.mock('../referral-floor', () => ({ meetsReferralSignupFloor: async () => referralFloor.met }));

import { db } from '../../../../db/client';
import { setupWorkerDatabase } from '../../../../__tests__/worker-db';
import { __resetContributionPointsFlagForTests } from '../../../../services/contribution-points/read-flag';
import { contributionQueries } from '../queries';
import {
  asModelGroup,
  clearReadFixtures,
  contextFor,
  DRAFT_CLIMB,
  EARNER,
  insertLedgerRows,
  OTHER_SETTER,
  READABLE_CLIMBS,
  removeReadFixtures,
  seedReadAccountsAndClimbs,
  SPRAY_CLIMB,
  YOUNG_ACCOUNT,
  type SeedRow,
} from './ledger-seed';

const [CLIMB_A, CLIMB_B] = READABLE_CLIMBS;
const at = (iso: string) => new Date(iso);
const NOV_3 = at('2026-11-03T10:00:00Z');
const NOV_3_LATE = at('2026-11-03T23:30:00Z');
const NOV_9 = at('2026-11-09T08:00:00Z');
const OCT_30 = at('2026-10-30T12:00:00Z');

/** One row in every shape the reader must group or hide. */
const VARIED_ROWS: SeedRow[] = [
  // Two senders' rows on climb A, one day: one live group of 2 sends, angle from the facts.
  { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3, sourceId: 'kilter:a:s1', factAngle: 40 },
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, sourceId: 'kilter:a:s1', factAngle: 40, points: 3 },
  { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3_LATE, sourceId: 'kilter:a:s2', factAngle: 40 },
  // Another climber's send deleted and made private: both read "Send removed", one group.
  { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'send_deleted', factAngle: 40 },
  { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'send_private' },
  // Superseded rows never show.
  { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'superseded', points: 9 },
  // Ratings of one day share a group across climbs.
  { kind: 'help_rating', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 1 },
  { kind: 'help_rating_scarce', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 1 },
  { kind: 'help_rating', climbUuid: CLIMB_B, earnedAt: NOV_3_LATE, points: 1 },
  // A climb back in someone else's drafts, and a spray climb: never named.
  { kind: 'help_rating', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9, points: 1 },
  { kind: 'help_first_beta', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9, points: 10, revokeReason: 'video_removed' },
  { kind: 'help_first_beta', climbUuid: SPRAY_CLIMB, earnedAt: NOV_9, points: 10 },
  // Last month: the climb's own reason, your own send's reason, and an anonymised row.
  { kind: 'setting_send', climbUuid: CLIMB_B, earnedAt: OCT_30, revokeReason: 'climb_hidden' },
  {
    kind: 'help_rating',
    climbUuid: CLIMB_B,
    earnedAt: OCT_30,
    points: 1,
    revokeReason: 'send_private',
    sourceId: 'kilter:cp-read-climb-b:45',
  },
  { kind: 'setting_send', climbUuid: null, earnedAt: OCT_30, sourceId: 'closed:1', revokeReason: 'send_removed' },
  // A closed account's send, early and star rows share one anonymised source: one send.
  ...SETTING_SEND_KINDS.map((kind): SeedRow => ({
    kind,
    climbUuid: CLIMB_A,
    earnedAt: NOV_9,
    sourceId: 'closed:900',
    revokeReason: 'send_removed',
  })),
  // Every other shown reason: your own deleted send, the climb back in drafts, and corrections.
  { kind: 'help_rating', climbUuid: CLIMB_B, earnedAt: NOV_9, points: 1, revokeReason: 'send_deleted' },
  { kind: 'setting_send', climbUuid: CLIMB_B, earnedAt: NOV_9, revokeReason: 'climb_draft' },
  { kind: 'setting_send', climbUuid: CLIMB_B, earnedAt: NOV_9, revokeReason: 'corrected' },
  { kind: 'setting_send', climbUuid: CLIMB_B, earnedAt: NOV_9, revokeReason: 'video_removed' },
  // Invites: month groups, only above the signup floor.
  { kind: 'community_referral', climbUuid: null, earnedAt: NOV_3, sourceId: 'invitee-1', points: 10 },
  { kind: 'community_referral', climbUuid: null, earnedAt: NOV_9, sourceId: 'invitee-2', points: 10 },
  {
    kind: 'community_referral',
    climbUuid: null,
    earnedAt: OCT_30,
    sourceId: 'invitee-3',
    revokeReason: 'invite_removed',
  },
];

const asPage = (page: ContributionHistoryPage | null): ContributionHistoryPage => {
  if (!page) {
    throw new Error('expected a history page');
  }
  return page;
};

async function readAllPages(userId: string, first: number): Promise<ContributionHistoryGroup[]> {
  const groups: ContributionHistoryGroup[] = [];
  let after: string | null = null;
  for (let pageNumber = 0; pageNumber < 20; pageNumber++) {
    const page = asPage(
      await contributionQueries.myContributionHistory(undefined, { first, after }, contextFor(userId)),
    );
    groups.push(...page.groups);
    expect(page.hasMore).toBe(page.cursor !== null);
    if (!page.cursor) {
      return groups;
    }
    after = page.cursor;
  }
  throw new Error('history did not end');
}

const byJson = (groups: readonly unknown[]) => groups.map((group) => JSON.stringify(group)).sort();

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedReadAccountsAndClimbs();
});

beforeEach(async () => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
  __resetContributionPointsFlagForTests();
  referralFloor.met = false;
  await seedReadAccountsAndClimbs();
  await clearReadFixtures();
  await db.delete(contributionTotals).where(eq(contributionTotals.userId, EARNER));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db.delete(contributionTotals).where(eq(contributionTotals.userId, EARNER));
  await removeReadFixtures();
});

describe('myContributionHistory grouping', () => {
  it.each([
    ['below the signup floor', false],
    ['above the signup floor', true],
  ])('groups exactly as the shared history model, %s', async (_label, floorMet) => {
    referralFloor.met = floorMet;
    const modelRows = await insertLedgerRows(VARIED_ROWS);
    const expected = buildHistoryGroups(modelRows, { showReferrals: floorMet }).map((group) => ({
      period: group.period,
      kindGroup: group.kindGroup,
      climb: group.climb,
      unreadableClimb: group.unreadableClimb,
      angle: group.angle,
      count: group.count,
      points: group.points,
      revoked: group.revoked,
      reason: group.reason,
    }));
    const groups = await readAllPages(EARNER, 50);
    expect(byJson(groups.map(asModelGroup))).toEqual(byJson(expected));
    expect(groups.some((group) => group.kind === 'referral')).toBe(floorMet);
    const shownReasons = new Set(groups.map((group) => group.revokeReason).filter(Boolean));
    const everyStaticReason = ['climbDraft', 'climbHidden', 'corrected', 'sendDeleted', 'sendPrivate', 'sendRemoved'];
    expect(shownReasons).toEqual(
      new Set([...everyStaticReason, 'videoRemoved', ...(floorMet ? ['inviteRemoved'] : [])]),
    );
    const closedSend = groups.find(
      (group) => group.period === '2026-11-09' && group.climb?.uuid === CLIMB_A && group.revokeReason === 'sendRemoved',
    );
    expect(closedSend).toMatchObject({ kind: 'sends', count: 1, points: 6 });
  });

  it('pages two at a time without a gap or a repeat, newest month first', async () => {
    referralFloor.met = true;
    await insertLedgerRows(VARIED_ROWS);
    const allAtOnce = await readAllPages(EARNER, 50);
    const paged = await readAllPages(EARNER, 2);
    expect(paged).toEqual(allAtOnce);
    expect(paged.length).toBeGreaterThan(6);
    const months = paged.map((group) => group.period.slice(0, 7));
    expect(months).toEqual([...months].sort().reverse());
    // A month's referral group sits after its day groups.
    const november = paged.filter((group) => group.period.startsWith('2026-11'));
    expect(november[november.length - 1]).toMatchObject({ kind: 'referral', period: '2026-11', count: 2 });
  });

  it('names a readable climb, and returns null once its setter pulls it back to drafts', async () => {
    await insertLedgerRows([{ kind: 'help_rating', climbUuid: CLIMB_B, earnedAt: NOV_9, points: 1 }]);
    const [readable] = asPage(
      await contributionQueries.myContributionHistory(undefined, {}, contextFor(EARNER)),
    ).groups;
    expect(readable.climb).toEqual({
      uuid: CLIMB_B,
      boardType: 'kilter',
      name: `Climb ${CLIMB_B}`,
      frames: 'p1r12',
      layoutId: 1,
    });
    expect([readable.unreadableClimb, readable.angle]).toEqual([false, 40]);

    await db.update(boardClimbs).set({ isDraft: true }).where(eq(boardClimbs.uuid, CLIMB_B));
    try {
      const [drafted] = asPage(
        await contributionQueries.myContributionHistory(undefined, {}, contextFor(EARNER)),
      ).groups;
      expect([drafted.climb, drafted.unreadableClimb]).toEqual([null, true]);
      expect(JSON.stringify(drafted)).not.toContain(CLIMB_B);
    } finally {
      await db.update(boardClimbs).set({ isDraft: false }).where(eq(boardClimbs.uuid, CLIMB_B));
    }
  });

  it('reads only the signed-in climber’s rows', async () => {
    await insertLedgerRows([{ kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3, userId: OTHER_SETTER }]);
    const own = asPage(await contributionQueries.myContributionHistory(undefined, {}, contextFor(EARNER)));
    expect(own.groups).toEqual([]);
    const theirs = asPage(await contributionQueries.myContributionHistory(undefined, {}, contextFor(OTHER_SETTER)));
    expect(theirs.groups).toHaveLength(1);
  });

  it('refuses a cursor it did not write as bad input', async () => {
    const read = contributionQueries.myContributionHistory(undefined, { after: 'not-a-cursor' }, contextFor(EARNER));
    await expect(read).rejects.toThrow('Invalid contribution history cursor');
    await expect(read).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
  });
});

describe('myContributionStanding', () => {
  it('places the totals on the rung ladder and leaves unvested invites out', async () => {
    await db.insert(contributionTotals).values({
      userId: EARNER,
      lifetimePoints: 260,
      settingPoints: 176,
      helpPoints: 64,
      communityPoints: 20,
    });
    const now = new Date();
    const seeds: SeedRow[] = [
      { kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: new Date(now.getTime() - 60_000), points: 4 },
      {
        kind: 'setting_send',
        climbUuid: CLIMB_A,
        earnedAt: new Date(now.getTime() - 60_000),
        revokeReason: 'corrected',
      },
      { kind: 'community_referral', climbUuid: null, earnedAt: new Date(now.getTime() - 60_000), points: 10 },
      { kind: 'setting_send', climbUuid: CLIMB_B, earnedAt: OCT_30, points: 2 },
    ];
    await insertLedgerRows(seeds);
    const sameMonth = (seed: SeedRow) => utcMonth(seed.earnedAt) === utcMonth(new Date());
    const livePoints = (includeCommunity: boolean) =>
      seeds
        .filter((seed) => !seed.revokeReason && sameMonth(seed))
        .filter((seed) => includeCommunity || seed.kind !== 'community_referral')
        .reduce((sum, seed) => sum + (seed.points ?? 2), 0);

    expect(await contributionQueries.myContributionStanding(undefined, undefined, contextFor(EARNER))).toEqual({
      lifetimePoints: 240,
      settingPoints: 176,
      helpPoints: 64,
      communityPoints: 0,
      pointsThisMonth: livePoints(false),
      rung: 3,
      rungFloor: 100,
      nextRungAt: 250,
      pointsStartOn: null,
    });

    referralFloor.met = true;
    expect(await contributionQueries.myContributionStanding(undefined, undefined, contextFor(EARNER))).toMatchObject({
      lifetimePoints: 260,
      communityPoints: 20,
      pointsThisMonth: livePoints(true),
      rung: 4,
      rungFloor: 250,
      nextRungAt: 600,
    });
  });

  it('says when points start for an account younger than 14 days, with no rung below 10 points', async () => {
    const standing = await contributionQueries.myContributionStanding(undefined, undefined, contextFor(YOUNG_ACCOUNT));
    const startsOn = new Date(Date.now() + 11 * 86_400_000).toISOString().slice(0, 10);
    expect(standing).toMatchObject({ lifetimePoints: 0, rung: null, rungFloor: null, nextRungAt: 10 });
    // Within a minute of UTC midnight the day can tick over between the two clocks.
    expect([startsOn, new Date(Date.now() + 11 * 86_400_000 - 120_000).toISOString().slice(0, 10)]).toContain(
      standing?.pointsStartOn,
    );
  });
});

describe('gates', () => {
  it('answers null with the flag off, and when signed out', async () => {
    await insertLedgerRows([{ kind: 'setting_send', climbUuid: CLIMB_A, earnedAt: NOV_3 }]);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points=false');
    __resetContributionPointsFlagForTests();
    expect(await contributionQueries.myContributionStanding(undefined, undefined, contextFor(EARNER))).toBeNull();
    expect(await contributionQueries.myContributionHistory(undefined, {}, contextFor(EARNER))).toBeNull();

    // No override and no PostHog key: fails closed.
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '');
    __resetContributionPointsFlagForTests();
    expect(await contributionQueries.myContributionStanding(undefined, undefined, contextFor(EARNER))).toBeNull();

    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'contribution-points');
    __resetContributionPointsFlagForTests();
    expect(await contributionQueries.myContributionStanding(undefined, undefined, contextFor(null))).toBeNull();
    expect(await contributionQueries.myContributionHistory(undefined, {}, contextFor(null))).toBeNull();
  });
});
