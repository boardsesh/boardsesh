/**
 * The full rebuild on the real test Postgres (rebuild.ts): the request the
 * first run leaves waits for an operator, a started rebuild backfills facts
 * from the ticks, replans everyone and recomputes the totals, a rebuild over a
 * correct ledger writes nothing, and a stale fact or a drifted total is put
 * right. A plan-only start waits for complete facts, and a closed account
 * that only revoked rows name is anonymised. The dry run reports the same
 * rows without writing any.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  boardseshTicks,
  contributionPoints,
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
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  insertPastSend,
  ledgerRows,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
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
    expect((await ledgerRows()).map((row) => [row.userId, row.kind, row.revoked])).toEqual(
      SETTERS.flatMap((setterId) => [
        [setterId, 'setting_early', false],
        [setterId, 'setting_send', false],
      ]),
    );
    for (const setterId of SETTERS) {
      expect((await totalsByUser()).get(setterId)).toEqual({ lifetime: 5, setting: 5, help: 0, community: 0 });
    }
  });

  it('writes nothing when rebuilding a ledger the worker kept right', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const rowsBefore = await ledgerRows();

    await startContributionRebuild(db);
    const rebuilt = await settleAndRun();
    expect(rebuilt.rebuildPages).toBeGreaterThanOrEqual(4);
    expect([rebuilt.inserted, rebuilt.revoked, rebuilt.superseded, rebuilt.restored]).toEqual([0, 0, 0, 0]);
    expect(rebuilt.totalsCorrected).toBe(0);
    expect(await ledgerRows()).toEqual(rowsBefore);
  });

  it('drops a fact whose tick is gone, revokes what it held up and repairs drifted totals', async () => {
    await sendFirstTwoSetters();
    // A fact the feed never told the worker to remove: the sender's third setter.
    await db.insert(contributionTickFacts).values({
      tickUuid: 'cp-stale-fact',
      userId: SENDER,
      boardType: BOARD,
      climbUuid: CLIMBS[2],
      angle: ANGLE,
      status: 'send',
      createdAt: sql`now() - interval '1 hour'`,
      climbedAt: sql`now() - interval '1 hour'`,
    });
    await settleAndRun();
    expect((await ledgerRows()).filter((row) => !row.revoked)).toHaveLength(6);
    await db.update(contributionTotals).set({ lifetimePoints: 999 }).where(eq(contributionTotals.userId, SETTERS[0]));

    // A plan-only rebuild trusts the facts, so the stale one still counts.
    await startContributionRebuild(db, { planOnly: true });
    const planOnly = await settleAndRun();
    expect([planOnly.revoked, planOnly.totalsCorrected]).toEqual([0, 1]);

    await startContributionRebuild(db);
    const rebuilt = await settleAndRun();
    expect(rebuilt.revoked).toBe(6);
    expect(await senderFacts()).toHaveLength(2);
    expect((await ledgerRows()).every((row) => row.revoked)).toBe(true);
    for (const setterId of SETTERS) {
      expect((await totalsByUser()).get(setterId)?.lifetime).toBe(0);
    }
  });

  it('refuses a plan-only start while a rebuild waits or walks the facts', async () => {
    for (const stored of ['requested', 'facts:cp-tick-midway']) {
      await db.update(contributionState).set({ rebuildCursor: stored });
      const status = await startContributionRebuild(db, { planOnly: true });
      expect([status.started, status.factsIncomplete]).toEqual([false, true]);
      expect((await db.select().from(contributionState))[0].rebuildCursor).toBe(stored);
    }
    await db.update(contributionState).set({ rebuildCursor: 'totals:' });
    const restarted = await startContributionRebuild(db, { planOnly: true });
    expect(restarted).toEqual({ started: true, cursor: { state: 'running', phase: 'plan', after: '' } });
  });

  it('anonymises a closed account that only revoked rows still name', async () => {
    await sendFirstTwoSetters();
    await insertPastSend({ climbUuid: CLIMBS[2], daysAgo: 1 });
    await settleAndRun();
    await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, SENDER));
    await settleAndRun();
    expect((await ledgerRows()).map((row) => [row.actorId, row.revoked])).toEqual(
      Array.from({ length: 6 }, () => [SENDER, true]),
    );

    // Gone by a path that leaves no outbox key and no fact for the tail to close it from.
    await db.delete(users).where(eq(users.id, SENDER));
    await startContributionRebuild(db, { planOnly: true });
    const rebuilt = await settleAndRun();
    expect(rebuilt.anonymised).toBe(6);
    expect((await ledgerRows()).map((row) => [row.actorId, row.tickUuid, row.revoked])).toEqual(
      Array.from({ length: 6 }, () => [null, null, true]),
    );
  });

  it('reports what a rebuild would write from the ticks themselves, writing nothing', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const kept = await readOnlyDryRun();
    expect(kept.diff).toEqual({ insert: 0, revoke: 0, supersede: 0, restore: 0, supersededRate: null });
    expect(kept.rowsByKind).toEqual({
      help_rating: { rows: 1, points: 1 },
      help_rating_scarce: { rows: 1, points: 1 },
      setting_early: { rows: 3, points: 9 },
      setting_send: { rows: 3, points: 6 },
      setting_star: { rows: 1, points: 2 },
    });
    expect(kept.rungDistribution).toEqual({ none: 4 });
    expect(kept.settersWithOutsideSends).toEqual({ count: 3, medianRung: 0, topPercentRung: 0 });
    expect(kept.topSenderShare.settersWithFewSenders).toBe(3);
    // Every row here is placed; the two caused by the first send carry its gym and board.
    expect([kept.place.rowsWithPlace, kept.place.gymShare, kept.place.boardShare]).toEqual([9, 2 / 9, 2 / 9]);
    expect(kept.adversarialProfile.days).toBe(90);

    // With the worker's facts and ledger gone, the ticks still give the same rows, all new.
    await db.delete(contributionTickFacts);
    await db.delete(contributionPoints);
    const fromTicks = await readOnlyDryRun();
    expect(fromTicks.rowsByKind).toEqual(kept.rowsByKind);
    expect(fromTicks.diff.insert).toBe(9);
    expect(fromTicks.ledger).toEqual({ rows: 0, supersededRows: 0, supersededShare: null });
    expect(await senderFacts()).toEqual([]);
    expect((await readOnlyDryRun('facts')).earners).toBe(0);
  });
});
