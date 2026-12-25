/**
 * `myContributionHistory` against the real test Postgres (#8409): the SQL
 * grouping gives exactly what the shared history model gives for the same
 * rows, for every live kind, pages without gaps or repeats, names a climb only
 * when the viewer may read it, hides referral groups below the 5-signup
 * display floor (lifetime groups only from it, first on the first page),
 * never reads another climber's rows, and answers null with the flag off or
 * signed out.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { buildHistoryGroups, LIVE_CONTRIBUTION_KINDS, REFERRAL_DISPLAY_FLOOR } from '@boardsesh/contribution-points';
import { boardClimbs } from '@boardsesh/db/schema';
import type { ContributionHistoryGroup, ContributionHistoryPage } from '@boardsesh/shared-schema/generated';

const referrals = vi.hoisted(() => ({ countedSignups: 0 }));
vi.mock('../referral-floor', () => ({ countedReferralSignups: async () => referrals.countedSignups }));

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
  type SeedRow,
} from './ledger-seed';

const [CLIMB_A, CLIMB_B] = READABLE_CLIMBS;
const at = (iso: string) => new Date(iso);
/** A Sunday: the week of Monday 26 October. */
const NOV_1 = at('2026-11-01T10:00:00Z');
const NOV_3 = at('2026-11-03T10:00:00Z');
const NOV_3_LATE = at('2026-11-03T23:30:00Z');
const NOV_9 = at('2026-11-09T08:00:00Z');
const OCT_30 = at('2026-10-30T12:00:00Z');
/** A Tuesday: the week of Monday 30 November. */
const DEC_1 = at('2026-12-01T09:00:00Z');

/** One row in every shape the reader must group or hide. */
const VARIED_ROWS: SeedRow[] = [
  // Active weeks: by the ISO week's Monday, even across a month boundary. The
  // worker writes the week's first tick's place: a readable climb names it and
  // takes the fact's angle, a climb back in drafts reads "A climb".
  { kind: 'climb_participation', climbUuid: null, earnedAt: NOV_1, points: 5 },
  { kind: 'climb_participation', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 5, factAngle: 40 },
  { kind: 'climb_participation', climbUuid: DRAFT_CLIMB, earnedAt: DEC_1, points: 5, factAngle: 35 },
  // First sends of one day share a group across climbs; strength has its own.
  { kind: 'climb_first_send', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 5, factAngle: 40 },
  { kind: 'climb_first_send', climbUuid: CLIMB_B, earnedAt: NOV_3_LATE, points: 5, factAngle: 45 },
  { kind: 'climb_strength', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 4, factAngle: 40 },
  // Your own first sends taken back: your own reasons show.
  { kind: 'climb_first_send', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9, points: 5, revokeReason: 'send_deleted' },
  { kind: 'climb_first_send', climbUuid: CLIMB_B, earnedAt: OCT_30, points: 5, revokeReason: 'send_private' },
  // Two senders early on climb A, one later: a group per kind, counted in senders, angle from the facts.
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, sourceId: 'kilter:a:s1', factAngle: 40, points: 3 },
  {
    kind: 'setting_early',
    climbUuid: CLIMB_A,
    earnedAt: NOV_3_LATE,
    sourceId: 'kilter:a:s2',
    factAngle: 40,
    points: 3,
  },
  { kind: 'setting_later', climbUuid: CLIMB_A, earnedAt: NOV_3, sourceId: 'kilter:a:s11', factAngle: 40, points: 1 },
  // Another climber's send deleted and made private: both read "Send removed", one group.
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'send_deleted', factAngle: 40 },
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'send_private' },
  // Superseded rows never show.
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, revokeReason: 'superseded', points: 9 },
  // Ratings of one day share a group per field across climbs; the scarce bonus folds in.
  { kind: 'help_rating_quality', climbUuid: CLIMB_A, earnedAt: NOV_3 },
  { kind: 'help_rating_quality_scarce', climbUuid: CLIMB_A, earnedAt: NOV_3, points: 1 },
  { kind: 'help_rating_quality', climbUuid: CLIMB_B, earnedAt: NOV_3_LATE },
  { kind: 'help_rating_grade', climbUuid: CLIMB_B, earnedAt: NOV_3 },
  { kind: 'help_rating_grade_scarce', climbUuid: CLIMB_B, earnedAt: NOV_3, points: 1 },
  // A climb back in someone else's drafts, and a spray climb: never named.
  { kind: 'help_rating_grade', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9 },
  { kind: 'help_beta_first', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9, points: 20, revokeReason: 'video_removed' },
  { kind: 'help_beta_alternative', climbUuid: SPRAY_CLIMB, earnedAt: NOV_9, points: 10 },
  // One day and kind with a readable and an unreadable per-climb group: the page order puts `kilter:…` first.
  { kind: 'help_beta_wanted', climbUuid: CLIMB_A, earnedAt: NOV_9, points: 30 },
  { kind: 'help_beta_wanted', climbUuid: DRAFT_CLIMB, earnedAt: NOV_9, points: 30 },
  // Last month: the climb's own reason, your own rating's reason, and an anonymised row.
  { kind: 'setting_later', climbUuid: CLIMB_B, earnedAt: OCT_30, points: 1, revokeReason: 'climb_hidden' },
  {
    kind: 'help_rating_quality',
    climbUuid: CLIMB_B,
    earnedAt: OCT_30,
    revokeReason: 'send_private',
    sourceId: 'kilter:cp-read-climb-b:45',
  },
  { kind: 'setting_early', climbUuid: null, earnedAt: OCT_30, sourceId: 'closed:1', revokeReason: 'send_removed' },
  // A closed account's taken-back rows on one climb share one anonymised source: one sender.
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_9, sourceId: 'closed:900', revokeReason: 'send_private' },
  { kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_9, sourceId: 'closed:900', revokeReason: 'send_removed' },
  // Every other shown reason: the climb back in drafts, and corrections.
  { kind: 'setting_later', climbUuid: CLIMB_B, earnedAt: NOV_9, points: 1, revokeReason: 'climb_draft' },
  { kind: 'setting_later', climbUuid: CLIMB_B, earnedAt: NOV_9, points: 1, revokeReason: 'corrected' },
  { kind: 'setting_later', climbUuid: CLIMB_B, earnedAt: NOV_9, points: 1, revokeReason: 'video_removed' },
  // Invites: lifetime groups per milestone, only from 5 counted signups.
  { kind: 'community_referral_activation', climbUuid: null, earnedAt: NOV_3, sourceId: 'invitee-1', points: 10 },
  { kind: 'community_referral_activation', climbUuid: null, earnedAt: NOV_9, sourceId: 'invitee-2', points: 10 },
  { kind: 'community_referral_retention', climbUuid: null, earnedAt: NOV_9, sourceId: 'invitee-1', points: 20 },
  {
    kind: 'community_referral_activation',
    climbUuid: null,
    earnedAt: OCT_30,
    sourceId: 'invitee-3',
    points: 10,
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
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await removeReadFixtures();
});

describe('myContributionHistory grouping', () => {
  it('seeds every live kind', () => {
    expect(new Set(VARIED_ROWS.map((row) => row.kind))).toEqual(new Set(LIVE_CONTRIBUTION_KINDS));
  });

  it.each([
    ['below the signup floor', REFERRAL_DISPLAY_FLOOR - 1],
    ['at the signup floor', REFERRAL_DISPLAY_FLOOR],
  ])('groups exactly as the shared history model, %s', async (_label, countedSignups) => {
    referrals.countedSignups = countedSignups;
    const floorMet = countedSignups >= REFERRAL_DISPLAY_FLOOR;
    const modelRows = await insertLedgerRows(VARIED_ROWS);
    const expected = buildHistoryGroups(modelRows, { showReferrals: floorMet }).map((group) => ({
      period: group.period,
      periodKind: group.periodKind,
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
    // In page order: the SQL keyset order is the model's order.
    expect(groups.map(asModelGroup)).toEqual(expected);
    expect(groups.some((group) => group.kind.startsWith('referral'))).toBe(floorMet);
    const shownReasons = new Set(groups.map((group) => group.revokeReason).filter(Boolean));
    const everyStaticReason = ['climbDraft', 'climbHidden', 'corrected', 'sendDeleted', 'sendPrivate', 'sendRemoved'];
    expect(shownReasons).toEqual(
      new Set([...everyStaticReason, 'videoRemoved', ...(floorMet ? ['inviteRemoved'] : [])]),
    );
    const closedSend = groups.find(
      (group) => group.period === '2026-11-09' && group.climb?.uuid === CLIMB_A && group.revokeReason === 'sendRemoved',
    );
    expect(closedSend).toMatchObject({ kind: 'settingEarly', count: 1, points: 4 });
    const weeks = groups
      .filter((group) => group.kind === 'activeWeek')
      .map((group) => [group.period, group.periodKind]);
    // Page order is newest period first.
    expect(weeks).toEqual([
      ['2026-11-30', 'week'],
      ['2026-11-02', 'week'],
      ['2026-10-26', 'week'],
    ]);
    const firstSends = groups.find((group) => group.kind === 'firstSends' && !group.revoked);
    expect(firstSends).toMatchObject({ period: '2026-11-03', count: 2, points: 10, climb: null, angle: null });
    const activeWeeks = groups.filter((group) => group.kind === 'activeWeek');
    expect(activeWeeks.map((group) => [group.climb?.uuid ?? null, group.unreadableClimb, group.angle])).toEqual([
      [null, true, 35],
      [CLIMB_A, false, 40],
      [null, false, null],
    ]);
    const betaWanted = groups.filter((group) => group.kind === 'betaWanted');
    expect(betaWanted.map((group) => [group.climb?.uuid ?? null, group.unreadableClimb])).toEqual([
      [CLIMB_A, false],
      [null, true],
    ]);
  });

  it('pages two at a time without a gap or a repeat, newest month first', async () => {
    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR;
    await insertLedgerRows(VARIED_ROWS);
    const allAtOnce = await readAllPages(EARNER, 50);
    const paged = await readAllPages(EARNER, 2);
    expect(paged).toEqual(allAtOnce);
    expect(paged.length).toBeGreaterThan(6);
    // The lifetime invite groups come first, one per milestone and one per kind taken back, with no date.
    const lifetime = paged.filter((group) => group.periodKind === 'all');
    expect(paged.slice(0, lifetime.length)).toEqual(lifetime);
    expect(lifetime).toMatchObject([
      { kind: 'referralActivation', period: 'all', revoked: false, count: 2, points: 20 },
      { kind: 'referralActivation', period: 'all', revoked: true, revokeReason: 'inviteRemoved', count: 1 },
      { kind: 'referralRetention', period: 'all', revoked: false, count: 1, points: 20 },
    ]);
    const months = paged.slice(lifetime.length).map((group) => group.period.slice(0, 7));
    expect(months).toEqual([...months].sort().reverse());
    // The week of Monday 30 November is November's, though its row was earned in December.
    expect(paged[lifetime.length]).toMatchObject({ kind: 'activeWeek', period: '2026-11-30' });
  });

  it('leaves a re-tiered (superseded) invite row out of the lifetime groups', async () => {
    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR;
    // A late activation pushed invitee-2 down a tier: its 10-point row was
    // superseded by a live 5-point row. Nothing was taken back.
    await insertLedgerRows([
      { kind: 'community_referral_activation', climbUuid: null, earnedAt: NOV_3, sourceId: 'invitee-1', points: 10 },
      {
        kind: 'community_referral_activation',
        climbUuid: null,
        earnedAt: NOV_9,
        sourceId: 'invitee-2',
        points: 10,
        revokeReason: 'superseded',
      },
      { kind: 'community_referral_activation', climbUuid: null, earnedAt: NOV_9, sourceId: 'invitee-2', points: 5 },
    ]);
    const groups = await readAllPages(EARNER, 50);
    expect(groups.map(({ kind, revoked, count, points }) => ({ kind, revoked, count, points }))).toEqual([
      { kind: 'referralActivation', revoked: false, count: 2, points: 15 },
    ]);
  });

  it('pages a cohort whose rows straddle months: every group once, invites first, no day skipped', async () => {
    referrals.countedSignups = REFERRAL_DISPLAY_FLOOR;
    // Signed up 2 January (activation 9 Jan, retention 30 Jan) and 28 January (4 Feb, 25 Feb).
    const invite = (
      kind: 'community_referral_activation' | 'community_referral_retention',
      iso: string,
      id: string,
    ) => ({
      kind,
      climbUuid: null,
      earnedAt: at(iso),
      sourceId: id,
      points: kind === 'community_referral_activation' ? 10 : 20,
    });
    // One row a day, each on its own source (a first send pays once per climb).
    const day = (iso: string, kind: SeedRow['kind'], climbUuid: string): SeedRow => ({
      kind,
      climbUuid,
      earnedAt: at(iso),
      points: 5,
    });
    const modelRows = await insertLedgerRows([
      invite('community_referral_activation', '2026-01-09T09:00:00Z', 'invitee-jan-2'),
      invite('community_referral_retention', '2026-01-30T09:00:00Z', 'invitee-jan-2'),
      invite('community_referral_activation', '2026-02-04T09:00:00Z', 'invitee-jan-28'),
      invite('community_referral_retention', '2026-02-25T09:00:00Z', 'invitee-jan-28'),
      day('2026-01-03T10:00:00Z', 'climb_first_send', CLIMB_A),
      day('2026-01-09T10:00:00Z', 'climb_first_send', CLIMB_B),
      day('2026-02-04T10:00:00Z', 'setting_early', CLIMB_A),
      day('2026-02-25T10:00:00Z', 'setting_later', CLIMB_B),
    ]);
    const expected = buildHistoryGroups(modelRows, { showReferrals: true });
    for (const first of [1, 2, 3, 50]) {
      const paged = await readAllPages(EARNER, first);
      expect(paged.map((group) => [group.period, group.kind, group.revoked])).toEqual(
        expected.map((group) => [group.period, group.kindGroup, group.revoked]),
      );
      expect(new Set(paged.map((group) => JSON.stringify(group))).size).toBe(paged.length);
    }
    const all = await readAllPages(EARNER, 1);
    expect(all.slice(0, 2)).toMatchObject([
      { kind: 'referralActivation', period: 'all', periodKind: 'all', count: 2, points: 20 },
      { kind: 'referralRetention', period: 'all', periodKind: 'all', count: 2, points: 40 },
    ]);
    expect(all.slice(2).map((group) => group.period)).toEqual(['2026-02-25', '2026-02-04', '2026-01-09', '2026-01-03']);
    // No invite group carries a date, so none dates an invitee's signup.
    for (const group of all.slice(0, 2)) {
      expect(JSON.stringify(group)).not.toMatch(/\d{4}-\d{2}/);
    }
  });

  it('names a readable climb, and returns null once its setter pulls it back to drafts', async () => {
    await insertLedgerRows([{ kind: 'help_rating_grade', climbUuid: CLIMB_B, earnedAt: NOV_9 }]);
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
    await insertLedgerRows([{ kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3, userId: OTHER_SETTER }]);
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

describe('gates', () => {
  it('answers null with the flag off, and when signed out', async () => {
    await insertLedgerRows([{ kind: 'setting_early', climbUuid: CLIMB_A, earnedAt: NOV_3 }]);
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
