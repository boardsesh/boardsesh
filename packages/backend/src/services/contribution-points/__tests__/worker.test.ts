/**
 * The contribution points worker end to end on the real test Postgres, with
 * the shipped logbook triggers: a send saved through `saveTick` becomes ledger
 * rows and totals, a rating earns help points, a deleted send takes them back,
 * and replaying the same changes or groups writes nothing.
 *
 * The sender has sent climbs by all three setters (sender diversity), so the
 * third-setter send vests the earlier two climbs as well.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  boardBetaLinks,
  contributionDirty,
  contributionState,
  contributionTickFacts,
  users,
} from '@boardsesh/db/schema';
import { climbGroupKey, senderGroupKey } from '@boardsesh/contribution-points';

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
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import {
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  finishRebuild,
  LAYOUT,
  ledgerRows,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  senderContext,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
} from './fixtures';

beforeAll(async () => {
  await setupWorkerDatabase();
  await seedAccountsAndClimbs();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

describe('contribution points worker', () => {
  it('turns a native send on another climber’s climb into setting rows and totals', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(null);
    const summary = await settleAndRun();

    expect(summary.changes).toBe(3);
    const rows = await ledgerRows();
    expect(rows.map((row) => [row.userId, row.kind, row.points, row.revoked])).toEqual(
      SETTERS.flatMap((setterId) => [
        [setterId, 'setting_early', 3, false],
        [setterId, 'setting_send', 2, false],
      ]),
    );
    expect(new Set(rows.map((row) => row.actorId))).toEqual(new Set([SENDER]));
    // The earlier climbs vest when the third setter's send lands, not before.
    const vestedAt = rows.find((row) => row.tickUuid === tickUuid)?.earnedAt;
    expect(vestedAt).toBeInstanceOf(Date);
    expect(new Set(rows.map((row) => row.earnedAt.getTime()))).toEqual(new Set([vestedAt?.getTime()]));
    // Place columns are copied from the causing tick and its climb.
    const firstClimbRows = rows.filter((row) => row.userId === SETTERS[0]);
    expect(firstClimbRows.map((row) => [row.boardId, row.gymId, row.layoutId])).toEqual([
      [501, 77, LAYOUT],
      [501, 77, LAYOUT],
    ]);
    const totals = await totalsByUser();
    for (const setterId of SETTERS) {
      expect(totals.get(setterId)).toEqual({ lifetime: 5, setting: 5, help: 0, community: 0 });
    }
    expect(totals.has(SENDER)).toBe(false);
  });

  it('pays the rater for stars and the setter for a 4-star send', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();

    const rows = await ledgerRows();
    expect(rows.filter((row) => row.userId === SENDER).map((row) => [row.kind, row.sourceId, row.points])).toEqual([
      ['help_rating', `${BOARD}:${CLIMBS[2]}:${ANGLE}`, 1],
      ['help_rating_scarce', `${BOARD}:${CLIMBS[2]}:${ANGLE}`, 1],
    ]);
    expect(rows.filter((row) => row.userId === SETTERS[2]).map((row) => row.kind)).toEqual([
      'setting_early',
      'setting_send',
      'setting_star',
    ]);
    const totals = await totalsByUser();
    expect(totals.get(SENDER)).toEqual({ lifetime: 2, setting: 0, help: 2, community: 0 });
    expect(totals.get(SETTERS[2])).toEqual({ lifetime: 7, setting: 7, help: 0, community: 0 });
  });

  it('revokes every row a deleted send held up and zeroes the totals', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(5);
    await settleAndRun();
    await tickMutations.deleteTick(undefined, { uuid: tickUuid }, senderContext());
    const summary = await settleAndRun();

    expect(summary.revoked).toBe(9);
    const rows = await ledgerRows();
    expect(rows.every((row) => row.revoked)).toBe(true);
    // The deleted send's own rows say so; the earlier climbs lost sender diversity.
    const reasons = new Map(rows.map((row) => [`${row.userId}:${row.kind}`, row.revokeReason]));
    expect(reasons.get(`${SETTERS[2]}:setting_send`)).toBe('send_deleted');
    expect(reasons.get(`${SENDER}:help_rating`)).toBe('send_deleted');
    expect(reasons.get(`${SETTERS[0]}:setting_send`)).toBe('corrected');
    const totals = await totalsByUser();
    for (const userId of [SENDER, ...SETTERS]) {
      expect(totals.get(userId)).toEqual({ lifetime: 0, setting: 0, help: 0, community: 0 });
    }
  });

  it('writes nothing when the same changes or the same groups are replayed', async () => {
    const [start] = await db.select().from(contributionState);
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const rowsBefore = await ledgerRows();
    const totalsBefore = await totalsByUser();

    await db.update(contributionState).set({ txid: start.txid, seq: start.seq });
    const replayed = await settleAndRun();
    expect(replayed.changes).toBe(3);

    await db.insert(contributionDirty).values([
      { groupKey: climbGroupKey(BOARD, CLIMBS[0]), reason: 'test' },
      { groupKey: senderGroupKey(SENDER), reason: 'test' },
    ]);
    const drained = await settleAndRun();
    expect(drained.dirtyKeys).toBe(2);

    for (const summary of [replayed, drained]) {
      expect([summary.inserted, summary.revoked, summary.superseded, summary.restored]).toEqual([0, 0, 0, 0]);
    }
    expect(await ledgerRows()).toEqual(rowsBefore);
    expect(await totalsByUser()).toEqual(totalsBefore);
    expect(await db.select().from(contributionDirty)).toEqual([]);
  });

  it('pays first beta for a verified video on the poster’s own send', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(null);
    await settleAndRun();
    await db.insert(boardBetaLinks).values({
      boardType: BOARD,
      climbUuid: CLIMBS[2],
      link: 'https://www.instagram.com/reel/CpFirstBeta1/',
      thumbnail: 'https://example.com/thumb.jpg',
      createdAt: new Date().toISOString(),
      createdByUserId: SENDER,
      tickUuid,
    });
    // Beta writers drop the climb's key in the outbox (#8409 PR 4); here the test does.
    await db.insert(contributionDirty).values({ groupKey: climbGroupKey(BOARD, CLIMBS[2]), reason: 'beta' });
    await settleAndRun();

    const rows = await ledgerRows();
    expect(rows.filter((row) => row.kind === 'help_first_beta').map((row) => [row.userId, row.points])).toEqual([
      [SENDER, 10],
    ]);
    expect((await totalsByUser()).get(SENDER)).toEqual({ lifetime: 10, setting: 0, help: 10, community: 0 });
  });

  it('holds the cursor while CONTRIBUTION_POINTS_WRITES=off', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(null);

    const held = await settleAndRun({ CONTRIBUTION_POINTS_WRITES: 'off' });
    expect(held.skipped).toBe(true);
    expect(await ledgerRows()).toEqual([]);

    const resumed = await settleAndRun();
    expect(resumed.changes).toBe(3);
    expect(await ledgerRows()).toHaveLength(6);
  });

  it('asks for a full rebuild when the feed generation changes, restarting one in progress', async () => {
    await db
      .update(contributionState)
      .set({ feedGeneration: sql`gen_random_uuid()`, rebuildCursor: `climb:${BOARD}:${CLIMBS[1]}` });
    await sendFirstTwoSetters();
    const summary = await settleAndRun();

    expect(summary.rebuildRequested).toBe(true);
    expect(summary.changes).toBe(0);
    const [state] = await db.select().from(contributionState);
    expect(state.rebuildCursor).toBe('requested');
  });

  it('keeps the facts current but writes no ledger rows while a rebuild is pending', async () => {
    await db.update(contributionState).set({ rebuildCursor: 'requested' });
    await db.insert(contributionDirty).values({ groupKey: senderGroupKey(SENDER), reason: 'test' });
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    const pending = await settleAndRun();

    expect([pending.changes, pending.groups, pending.inserted, pending.rebuildPending]).toEqual([3, 0, 0, true]);
    expect(await ledgerRows()).toEqual([]);
    expect(await totalsByUser()).toEqual(new Map());
    const facts = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect(facts).toHaveLength(3);
    // The rebuild replans every group from full facts, so the outbox key goes with the page.
    expect(await db.select().from(contributionDirty)).toEqual([]);

    await finishRebuild();
    await db.insert(contributionDirty).values({ groupKey: senderGroupKey(SENDER), reason: 'test' });
    const resumed = await settleAndRun();
    expect(resumed.rebuildPending).toBe(false);
    expect(await ledgerRows()).toHaveLength(7);
  });

  it('leaves outbox keys it has no planner for, so a newer replica can replan them', async () => {
    const futureKey = 'gym-wall:77';
    await db.insert(contributionDirty).values({ groupKey: futureKey, reason: 'newer version' });
    const summary = await settleAndRun();

    expect(summary.dirtyKeys).toBe(1);
    expect(summary.pages).toBe(1);
    expect((await db.select().from(contributionDirty)).map((entry) => entry.groupKey)).toEqual([futureKey]);
  });
});

describe('logbook_changes trigger (0298) WHEN list', () => {
  it('still fires on every tick column the contribution facts read', async () => {
    const rows = (await db.execute(sql`
      SELECT pg_get_triggerdef(oid) AS definition FROM pg_trigger
      WHERE tgname = 'trg_boardsesh_ticks_logbook_update'
    `)) as unknown as Array<{ definition: string }>;
    const compared = [...rows[0].definition.matchAll(/old\.(\w+) IS DISTINCT FROM/gi)].map((match) => match[1]);
    // Pinned: a change here must be checked against contribution_tick_facts. The facts read
    // user_id, board_type, climb_uuid, angle, status, quality, created_at, climbed_at and origin
    // directly; reporting_board_id, reporting_gym_id and reporting_time_precision reach the
    // feed through updated_at, which trg_boardsesh_ticks_set_updated_at bumps for them.
    expect(compared).toEqual([
      'uuid',
      'user_id',
      'board_type',
      'climb_uuid',
      'angle',
      'is_mirror',
      'status',
      'attempt_count',
      'quality',
      'difficulty',
      'is_benchmark',
      'comment',
      'climbed_at',
      'created_at',
      'updated_at',
      'origin',
      'aurora_id',
      'aurora_type',
      'aurora_synced_at',
      'kilter_id',
    ]);
    const updatedAtRows = (await db.execute(sql`
      SELECT pg_get_triggerdef(oid) AS definition FROM pg_trigger
      WHERE tgname = 'trg_boardsesh_ticks_set_updated_at'
    `)) as unknown as Array<{ definition: string }>;
    for (const column of ['reporting_board_id', 'reporting_gym_id', 'reporting_time_precision']) {
      expect(updatedAtRows[0].definition).not.toContain(`'${column}'`);
    }
  });
});
