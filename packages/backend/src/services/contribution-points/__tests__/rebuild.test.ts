/**
 * The full rebuild on the real test Postgres (rebuild.ts): the request the
 * first run leaves waits for an operator, a started rebuild backfills facts
 * and blockers from the ticks, replans every climber whole and recomputes the
 * totals, a rebuild over a correct ledger writes nothing, and a stale fact or
 * a drifted total is put right. A plan-only start waits for complete facts,
 * and a closed account that only revoked rows name is anonymised. The dry run
 * reports the same rows without writing any.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  boardClimbAliases,
  boardseshTicks,
  contributionPoints,
  contributionSendBlockers,
  contributionState,
  contributionTickFacts,
  contributionTotals,
  users,
} from '@boardsesh/db/schema';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { dryRunContributionRebuild } from '../dry-run';
import { readContributionRebuild, startContributionRebuild } from '../rebuild';
import {
  ALIAS_CLIMB,
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  insertPastSend,
  ledgerRows,
  livePoints,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  senderWeeks,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
} from './fixtures';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

async function senderFacts() {
  return db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
}

/** Three first sends and a participation row a week for the sender; 3 setting points for each setter. */
async function expectThreeFirstSends() {
  const weeks = await senderWeeks();
  expect(await livePoints()).toEqual(
    new Map([
      [`${SENDER}:climb_first_send`, 15],
      [`${SENDER}:climb_participation`, 5 * weeks.length],
      ...SETTERS.map((setterId) => [`${setterId}:setting_early`, 3] as const),
    ]),
  );
  const totals = await totalsByUser();
  for (const setterId of SETTERS) {
    expect(totals.get(setterId)).toEqual({ lifetime: 3, climbing: 0, setting: 3, help: 0, community: 0 });
  }
  const climbing = 15 + 5 * weeks.length;
  expect(totals.get(SENDER)).toEqual({ lifetime: climbing, climbing, setting: 0, help: 0, community: 0 });
}

async function readOnlyDryRun(ticksFrom: 'ticks' | 'facts' = 'ticks') {
  return db.transaction((transaction) => dryRunContributionRebuild(transaction, { ticksFrom, pageSize: 2 }), {
    isolationLevel: 'repeatable read',
    accessMode: 'read only',
  });
}

describe('contribution points rebuild', () => {
  it('waits for an operator after the first run, then backfills facts, rows and totals', async () => {
    await db.delete(contributionState);
    await sendFirstTwoSetters();
    await insertPastSend({ climbUuid: CLIMBS[2], daysAgo: 1 });
    const waiting = await settleAndRun();

    // The first run starts the cursor at the horizon, past these sends, and holds the ledger.
    expect([waiting.rebuildPhase, waiting.changes, waiting.rebuildPages]).toEqual(['requested', 0, 0]);
    expect(await senderFacts()).toEqual([]);
    expect(await ledgerRows()).toEqual([]);

    expect((await startContributionRebuild(db)).cursor).toEqual({ state: 'running', phase: 'facts', after: '' });
    const rebuilt = await settleAndRun();
    expect(rebuilt.rebuildPhase).toBe('idle');
    expect(await readContributionRebuild(db)).toEqual({ state: 'idle' });
    expect(await senderFacts()).toHaveLength(3);
    expect((await ledgerRows()).every((row) => !row.revoked)).toBe(true);
    await expectThreeFirstSends();
  });

  it('backfills an imported earlier send as a blocker, so the native send after it earns nothing', async () => {
    await db.delete(contributionState);
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 3, origin: 'aurora_pull' });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 1 });
    await settleAndRun();
    await startContributionRebuild(db);
    await settleAndRun();

    const blockers = await db
      .select({ userId: contributionSendBlockers.userId, climb: contributionSendBlockers.canonicalClimbUuid })
      .from(contributionSendBlockers);
    expect(blockers).toEqual([{ userId: SENDER, climb: CLIMBS[0] }]);
    // The import came first: no first send, no setter rank. The native tick still makes an active week.
    expect([...(await livePoints()).keys()]).toEqual([`${SENDER}:climb_participation`]);
  });

  it('writes nothing when rebuilding a ledger the worker kept right', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const rowsBefore = await ledgerRows();

    await startContributionRebuild(db);
    const rebuilt = await settleAndRun();
    expect(rebuilt.rebuildPages).toBeGreaterThanOrEqual(4);
    // Rows of every family were rebuilt: climbing, rating and setting.
    expect(new Set(rowsBefore.map((row) => row.kind.split('_')[0]))).toEqual(new Set(['climb', 'help', 'setting']));
    expect([rebuilt.inserted, rebuilt.revoked, rebuilt.superseded, rebuilt.restored]).toEqual([0, 0, 0, 0]);
    expect(rebuilt.totalsCorrected).toBe(0);
    expect(await ledgerRows()).toEqual(rowsBefore);
  });

  it('drops a fact whose tick is gone, revokes what it held up and repairs drifted totals', async () => {
    await sendFirstTwoSetters();
    // A fact the feed never told the worker to remove: the sender's send of the third climb,
    // logged in the same week as their send a day ago, so no active week depends on it.
    await db.insert(contributionTickFacts).values({
      tickUuid: 'cp-stale-fact',
      tickId: 1,
      userId: SENDER,
      boardType: BOARD,
      climbUuid: CLIMBS[2],
      canonicalClimbUuid: CLIMBS[2],
      angle: ANGLE,
      status: 'send',
      createdAt: sql`now() - interval '1 day'`,
      climbedAt: sql`now() - interval '1 day'`,
    });
    await settleAndRun();
    // The sender's week replans with it; nothing named the third climb, so its setter waits.
    expect((await livePoints()).get(`${SENDER}:climb_first_send`)).toBe(15);
    expect((await livePoints()).has(`${SETTERS[2]}:setting_early`)).toBe(false);
    await db.update(contributionTotals).set({ lifetimePoints: 999 }).where(eq(contributionTotals.userId, SETTERS[0]));

    // A plan-only rebuild trusts the facts, so the stale one counts for its setter too.
    await startContributionRebuild(db, { planOnly: true });
    const planOnly = await settleAndRun();
    expect([planOnly.inserted, planOnly.revoked, planOnly.totalsCorrected]).toEqual([1, 0, 1]);

    await startContributionRebuild(db);
    const rebuilt = await settleAndRun();
    // The first send on the third climb and the setter row it caused.
    expect(rebuilt.revoked).toBe(2);
    expect(await senderFacts()).toHaveLength(2);
    expect((await livePoints()).get(`${SENDER}:climb_first_send`)).toBe(10);
    expect((await livePoints()).has(`${SETTERS[2]}:setting_early`)).toBe(false);
    expect((await totalsByUser()).get(SETTERS[2])?.lifetime).toBe(0);
    expect((await totalsByUser()).get(SETTERS[0])?.lifetime).toBe(3);
  });

  it('refuses a plan-only start while a rebuild waits or walks the facts', async () => {
    for (const stored of ['requested', 'facts:cp-tick-midway']) {
      await db.update(contributionState).set({ rebuildCursor: stored });
      const status = await startContributionRebuild(db, { planOnly: true });
      expect([status.started, status.factsIncomplete]).toEqual([false, true]);
      // A refused start sets no referral cutoff either.
      expect((await db.select().from(contributionState))[0]).toMatchObject({
        rebuildCursor: stored,
        referralCutoff: null,
      });
    }
    await db.update(contributionState).set({ rebuildCursor: 'totals:' });
    const now = new Date('2026-11-20T10:42:00Z');
    const restarted = await startContributionRebuild(db, { planOnly: true, now });
    expect(restarted).toEqual({
      started: true,
      cursor: { state: 'running', phase: 'plan', after: '' },
      referralCutoff: new Date('2026-11-20T10:00:00Z'),
      referralCutoffSet: true,
    });
    // A second start keeps the first cutoff (Route A sets it only while NULL).
    const again = await startContributionRebuild(db, { planOnly: true, now: new Date('2026-11-21T00:00:00Z') });
    expect(again).toMatchObject({ referralCutoff: new Date('2026-11-20T10:00:00Z'), referralCutoffSet: false });
  });

  it('anonymises a closed account that only revoked rows still name', async () => {
    await sendFirstTwoSetters();
    await insertPastSend({ climbUuid: CLIMBS[2], daysAgo: 1 });
    await settleAndRun();
    await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, SENDER));
    await settleAndRun();
    const setterRows = (await ledgerRows()).filter((row) => row.userId !== SENDER);
    expect(setterRows.map((row) => [row.actorId, row.revoked])).toEqual(SETTERS.map(() => [SENDER, true]));

    // Gone by a path that leaves no outbox key and no fact for the tail to close it from.
    // The sender's own rows go with the account; the rows they caused stay, anonymised.
    await db.delete(users).where(eq(users.id, SENDER));
    await startContributionRebuild(db, { planOnly: true });
    const rebuilt = await settleAndRun();
    expect(rebuilt.anonymised).toBe(SETTERS.length);
    expect((await ledgerRows()).map((row) => [row.userId, row.actorId, row.tickUuid, row.revoked])).toEqual(
      SETTERS.map((setterId) => [setterId, null, null, true]),
    );
  });

  it('reports what a rebuild would write from the ticks themselves, writing nothing', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const weeks = await senderWeeks();
    const kept = await readOnlyDryRun();
    expect(kept.diff).toEqual({ insert: 0, revoke: 0, supersede: 0, restore: 0, supersededRate: null });
    // The third send carries a quality and a grade opinion, both scarce.
    expect(kept.rowsByKind).toEqual({
      climb_first_send: { rows: 3, points: 15 },
      climb_participation: { rows: weeks.length, points: 5 * weeks.length },
      help_rating_grade: { rows: 1, points: 2 },
      help_rating_grade_scarce: { rows: 1, points: 1 },
      help_rating_quality: { rows: 1, points: 2 },
      help_rating_quality_scarce: { rows: 1, points: 1 },
      setting_early: { rows: 3, points: 9 },
    });
    const total = 15 + 5 * weeks.length + 6 + 9;
    expect(kept.totalPoints).toBe(total);
    expect(kept.categories.help).toEqual({ rows: 4, points: 6, share: 6 / total });
    expect(kept.categories.climbing.points).toBe(15 + 5 * weeks.length);
    expect(kept.weekly.userWeeks).toBe(SETTERS.length + weeks.length);
    // The sender reaches the first rung (26 or more points); each setter has 3.
    expect(kept.rungDistribution).toEqual({ '1': 1, none: 3 });
    expect(kept.settersWithOutsideSends).toEqual({ count: 3, medianRung: 0, topPercentRung: 0 });
    expect(kept.topSenderShare.settersWithFewSenders).toBe(3);
    // Every row is placed; those the first send caused carry its gym and board.
    expect(kept.place.rowsWithPlace).toBe(10 + weeks.length);
    expect(kept.place.gymShare).toBeGreaterThan(0);
    // No baseline: the setter cap holds, and the pace target stays open.
    expect([kept.adversarialProfile.settingWithinCap, kept.adversarialProfile.meetsTarget]).toEqual([true, null]);
    // No cap clipped a candidate. Each setter's climb has one climber-week behind it.
    expect(Object.values(kept.capHits).every((hits) => hits === 0)).toBe(true);
    expect(kept.deviations.climbStateFanOut).toEqual({ worstClimb: 1, climbsOverOnePage: 0 });
    expect(kept.deviations.privateProfilePoints).toEqual({ climbing: 0, setting: 0, help: 0, community: 0 });

    // With the worker's facts and ledger gone, the ticks still give the same rows, all new.
    await db.delete(contributionTickFacts);
    await db.delete(contributionPoints);
    const fromTicks = await readOnlyDryRun();
    expect(fromTicks.rowsByKind).toEqual(kept.rowsByKind);
    expect(fromTicks.diff.insert).toBe(10 + weeks.length);
    expect(fromTicks.ledger).toEqual({ rows: 0, supersededRows: 0, supersededShare: null });
    expect(await senderFacts()).toEqual([]);
    expect((await readOnlyDryRun('facts')).earners).toBe(0);
  });

  it('reads imports and aliases from the ticks as the facts hold them', async () => {
    // An import a month ago blocks the first climb's native send; a send on an alias counts on the second climb.
    await db
      .insert(boardClimbAliases)
      .values({ boardType: BOARD, aliasUuid: ALIAS_CLIMB, canonicalUuid: CLIMBS[1], source: 'backfill' });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 30, origin: 'aurora_pull' });
    await insertPastSend({ climbUuid: CLIMBS[0], daysAgo: 1 });
    await insertPastSend({ climbUuid: ALIAS_CLIMB, daysAgo: 1 });
    await settleAndRun();
    const weeks = await senderWeeks();
    const expectedRows = {
      climb_first_send: { rows: 1, points: 5 },
      climb_participation: { rows: weeks.length, points: 5 * weeks.length },
      setting_early: { rows: 1, points: 3 },
    };
    expect([...(await livePoints()).keys()].sort()).toEqual(
      [`${SENDER}:climb_first_send`, `${SENDER}:climb_participation`, `${SETTERS[1]}:setting_early`].sort(),
    );

    // Both sources agree with each other and with the ledger the worker built: nothing to write.
    const fromTicks = await readOnlyDryRun('ticks');
    const fromFacts = await readOnlyDryRun('facts');
    expect(fromTicks.rowsByKind).toEqual(expectedRows);
    expect(fromFacts.rowsByKind).toEqual(expectedRows);
    expect([fromTicks.diff, fromFacts.diff]).toEqual([
      { insert: 0, revoke: 0, supersede: 0, restore: 0, supersededRate: null },
      { insert: 0, revoke: 0, supersede: 0, restore: 0, supersededRate: null },
    ]);

    // From an empty ledger the ticks still read the import as a blocker and the alias as the climb.
    await db.delete(contributionPoints);
    const fromTicksAgain = await readOnlyDryRun('ticks');
    expect(fromTicksAgain.rowsByKind).toEqual(expectedRows);
    expect(fromTicksAgain.diff.insert).toBe(2 + weeks.length);
    expect((await readOnlyDryRun('facts')).diff.insert).toBe(2 + weeks.length);
  });
});
