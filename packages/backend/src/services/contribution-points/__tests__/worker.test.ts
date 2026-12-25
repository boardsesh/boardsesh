/**
 * The contribution points worker end to end on the real test Postgres, with
 * the shipped logbook triggers: a send saved through `saveTick` becomes
 * climbing, rating and setting rows and totals, a deleted send takes its rows
 * back, and replaying the same changes or outbox keys writes nothing. The
 * science rules themselves (blockers, aliases, strength, climb state) are in
 * science.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, inArray, sql } from 'drizzle-orm';
import postgres from 'postgres';
import {
  betaLinkRemovals,
  contributionDirty,
  contributionState,
  contributionTickFacts,
  logbookChangeWatermark,
  users,
} from '@boardsesh/db/schema';
import {
  climberClimbGroupKey,
  climberWeekGroupKey,
  isoWeek,
  raterClimbAngleGroupKey,
  setterClimbGroupKey,
} from '@boardsesh/contribution-points';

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
import { getWorkerDatabaseUrl, setupWorkerDatabase } from '../../../__tests__/worker-db';
import { waitForLogbookFeedHorizon } from '../../../__tests__/logbook-feed-horizon';
import { tickMutations } from '../../../graphql/resolvers/ticks/mutations';
import { enqueueBetaReplan } from '../enqueue';
import {
  ALL_USERS,
  ANGLE,
  BOARD,
  CLIMBS,
  finishRebuild,
  insertPastSend,
  LAYOUT,
  ledgerRows,
  livePoints,
  postUserBeta,
  resetLedger,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  senderContext,
  senderWeeks,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
  totalsByUser,
} from './fixtures';
import { formatRebuildCursor } from '../rebuild-cursor';
import { runContributionPage } from '../tail';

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

/** Wait until a session in this database waits on a row lock: the page blocked on the cursor row. */
async function waitForLockWaiter(): Promise<void> {
  const deadline = Date.now() + 4_000;
  for (;;) {
    const [{ waiting }] = (await db.execute(sql`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%contribution_state%'
    `)) as unknown as Array<{ waiting: number }>;
    if (waiting > 0) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error('The contribution page never waited on the cursor row');
    }
    await new Promise((settle) => setTimeout(settle, 20));
  }
}

/** The sender's rows for three first sends and a grade opinion on the third climb. */
function senderRowCount(weeks: readonly string[], ratingRows: number) {
  return CLIMBS.length + weeks.length + ratingRows;
}

describe('contribution points worker', () => {
  it('turns native sends into climbing, rating and setting rows and totals', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(null);
    const summary = await settleAndRun();

    expect(summary.changes).toBe(3);
    const weeks = await senderWeeks();
    const points = await livePoints();
    expect(points).toEqual(
      new Map([
        [`${SENDER}:climb_first_send`, 15],
        [`${SENDER}:climb_participation`, 5 * weeks.length],
        // saveThirdSetterSend logs a grade opinion; nobody rated before, so it is scarce.
        [`${SENDER}:help_rating_grade`, 2],
        [`${SENDER}:help_rating_grade_scarce`, 1],
        ...SETTERS.map((setterId) => [`${setterId}:setting_early`, 3] as const),
      ]),
    );
    const rows = await ledgerRows();
    expect(rows.every((row) => !row.revoked)).toBe(true);
    expect(new Set(rows.map((row) => row.actorId))).toEqual(new Set([SENDER]));
    // Place columns are copied from the causing tick and its climb.
    const firstClimbRow = rows.find((row) => row.userId === SETTERS[0]);
    expect([firstClimbRow?.boardId, firstClimbRow?.gymId, firstClimbRow?.layoutId]).toEqual([501, 77, LAYOUT]);
    const thirdClimbRow = rows.find((row) => row.userId === SETTERS[2]);
    expect(thirdClimbRow?.tickUuid).toBe(tickUuid);
    // The setter row sits in the ISO week of the sender's first send, by its server time.
    const [thirdFact] = await db
      .select({ createdAt: contributionTickFacts.createdAt })
      .from(contributionTickFacts)
      .where(eq(contributionTickFacts.tickUuid, tickUuid));
    expect(thirdClimbRow?.bucket).toBe(isoWeek(thirdFact.createdAt));
    const totals = await totalsByUser();
    for (const setterId of SETTERS) {
      expect(totals.get(setterId)).toEqual({ lifetime: 3, climbing: 0, setting: 3, help: 0, community: 0 });
    }
    const climbing = 15 + 5 * weeks.length;
    expect(totals.get(SENDER)).toEqual({ lifetime: climbing + 3, climbing, setting: 0, help: 3, community: 0 });
  });

  it('pays the rater for a quality and a grade opinion at the climb-angle', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();

    const rows = await ledgerRows();
    const ratingRows = rows.filter((row) => row.kind.startsWith('help_rating'));
    expect(ratingRows.map((row) => [row.userId, row.kind, row.points, row.climbUuid])).toEqual([
      [SENDER, 'help_rating_grade', 2, CLIMBS[2]],
      [SENDER, 'help_rating_grade_scarce', 1, CLIMBS[2]],
      [SENDER, 'help_rating_quality', 2, CLIMBS[2]],
      [SENDER, 'help_rating_quality_scarce', 1, CLIMBS[2]],
    ]);
    expect(new Set(ratingRows.map((row) => row.sourceId)).size).toBe(1);
    expect((await totalsByUser()).get(SENDER)?.help).toBe(6);
    // Stars no longer pay the setter: one row per sender.
    expect(rows.filter((row) => row.userId === SETTERS[2]).map((row) => row.kind)).toEqual(['setting_early']);
  });

  it('revokes the rows a deleted send held up and keeps the others', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(5);
    await settleAndRun();
    await tickMutations.deleteTick(undefined, { uuid: tickUuid }, senderContext());
    await settleAndRun();

    const rows = await ledgerRows();
    const revoked = rows.filter((row) => row.revoked);
    expect(revoked.every((row) => row.tickUuid === tickUuid && row.revokeReason === 'send_deleted')).toBe(true);
    // The third climb's first send, its four rating rows and its setter's row. The week's
    // participation row goes too when the deleted send was the only one that week.
    expect(
      revoked.filter((row) => row.kind !== 'climb_participation').map((row) => `${row.userId}:${row.kind}`),
    ).toEqual([
      `${SENDER}:climb_first_send`,
      `${SENDER}:help_rating_grade`,
      `${SENDER}:help_rating_grade_scarce`,
      `${SENDER}:help_rating_quality`,
      `${SENDER}:help_rating_quality_scarce`,
      `${SETTERS[2]}:setting_early`,
    ]);
    const points = await livePoints();
    expect(points.get(`${SENDER}:climb_first_send`)).toBe(10);
    expect(points.get(`${SETTERS[2]}:setting_early`)).toBeUndefined();
    expect(points.get(`${SETTERS[0]}:setting_early`)).toBe(3);
    expect(points.get(`${SENDER}:climb_participation`)).toBe(5 * (await senderWeeks()).length);
    const totals = await totalsByUser();
    expect(totals.get(SETTERS[2])?.lifetime).toBe(0);
    expect(totals.get(SENDER)?.help).toBe(0);
  });

  it('writes nothing when the same changes or the same outbox keys are replayed', async () => {
    const [start] = await db.select().from(contributionState);
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    await settleAndRun();
    const rowsBefore = await ledgerRows();
    const totalsBefore = await totalsByUser();

    await db.update(contributionState).set({ txid: start.txid, seq: start.seq });
    const replayed = await settleAndRun();
    expect(replayed.changes).toBe(3);

    const weeks = await senderWeeks();
    await db
      .insert(contributionDirty)
      .values([
        { groupKey: climberClimbGroupKey(SENDER, BOARD, CLIMBS[0]), reason: 'test' },
        { groupKey: setterClimbGroupKey(BOARD, CLIMBS[0]), reason: 'test' },
        { groupKey: raterClimbAngleGroupKey(SENDER, BOARD, CLIMBS[2], ANGLE), reason: 'test' },
        ...weeks.map((week) => ({ groupKey: climberWeekGroupKey(SENDER, week), reason: 'test' })),
      ]);
    const drained = await settleAndRun();
    expect(drained.dirtyKeys).toBe(3 + weeks.length);
    expect(drained.groups).toBeGreaterThan(0);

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
    await postUserBeta({
      boardType: BOARD,
      climbUuid: CLIMBS[2],
      link: 'https://www.instagram.com/reel/CpFirstBeta1/',
      tickUuid,
      boardId: null,
      angle: ANGLE,
      thumbnail: 'https://example.com/thumb.jpg',
      foreignUsername: null,
      createdAt: new Date().toISOString(),
      createdByUserId: SENDER,
    });
    await settleAndRun();

    const rows = await ledgerRows();
    expect(
      rows.filter((row) => row.kind.startsWith('help_beta')).map((row) => [row.userId, row.kind, row.points]),
    ).toEqual([[SENDER, 'help_beta_first', 20]]);
    expect((await totalsByUser()).get(SENDER)?.help).toBe(23);
  });

  it('takes first beta back from a video an admin took off and gives it to the next one', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(null);
    await settleAndRun();
    const video = (link: string, createdByUserId: string, createdAt: Date) =>
      postUserBeta({
        boardType: BOARD,
        climbUuid: CLIMBS[2],
        link,
        tickUuid: null,
        boardId: null,
        angle: ANGLE,
        thumbnail: 'https://example.com/thumb.jpg',
        foreignUsername: null,
        createdAt: createdAt.toISOString(),
        createdByUserId,
      });
    await video('https://www.instagram.com/reel/CpTakenOff1/', SENDER, new Date(Date.now() - 60_000));
    await video('https://www.instagram.com/reel/CpRightOne1/', SETTERS[0], new Date());
    await settleAndRun();
    const betaPoints = async () =>
      [...(await livePoints())]
        .filter(([key]) => key.includes(':help_beta'))
        .sort(([left], [right]) => left.localeCompare(right));
    expect(await betaPoints()).toEqual([
      [`${SENDER}:help_beta_first`, 20],
      [`${SETTERS[0]}:help_beta_alternative`, 10],
    ]);

    // The row stays in board_beta_links; every reader hides it (`linkNotTakenOff`).
    // No take-off writer exists yet: the one that comes must queue the climb like this.
    await db.transaction(async (transaction) => {
      await transaction.insert(betaLinkRemovals).values({
        videoIdentity: 'instagram:CpTakenOff1',
        boardType: BOARD,
        climbUuid: CLIMBS[2],
        reason: 'NOT_THE_CLIMB',
      });
      await enqueueBetaReplan(transaction, [{ boardType: BOARD, climbUuid: CLIMBS[2] }]);
    });
    await settleAndRun();

    expect(await betaPoints()).toEqual([[`${SETTERS[0]}:help_beta_first`, 20]]);
    const senderBeta = (await ledgerRows()).filter((row) => row.userId === SENDER && row.kind.startsWith('help_beta'));
    expect(senderBeta.map((row) => [row.kind, row.revoked])).toEqual([['help_beta_first', true]]);
  });

  it('holds the cursor while CONTRIBUTION_POINTS_WRITES=off', async () => {
    await sendFirstTwoSetters();
    await saveThirdSetterSend(null);

    const held = await settleAndRun({ CONTRIBUTION_POINTS_WRITES: 'off' });
    expect(held.skipped).toBe(true);
    expect(await ledgerRows()).toEqual([]);

    const resumed = await settleAndRun();
    expect(resumed.changes).toBe(3);
    expect(await ledgerRows()).toHaveLength(SETTERS.length + senderRowCount(await senderWeeks(), 2));
  });

  it('starts a full rebuild when the feed generation changes, restarting one in progress', async () => {
    await db
      .update(contributionState)
      // A running rebuild's position; the gap must replace it.
      .set({ feedGeneration: sql`gen_random_uuid()`, rebuildCursor: `plan:${SETTERS[1]}` });
    await sendFirstTwoSetters();
    await insertPastSend({ climbUuid: CLIMBS[2], daysAgo: 1 });
    const summary = await settleAndRun();

    // The gap skips the change rows; the rebuild's facts phase reads the ticks instead.
    expect([summary.rebuildRequested, summary.changes]).toEqual([true, 0]);
    expect(summary.rebuildPages).toBeGreaterThanOrEqual(3);
    const facts = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect(facts).toHaveLength(3);
    const [state] = await db.select().from(contributionState);
    expect(state.rebuildCursor).toBeNull();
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
  });

  it('keeps a requested rebuild waiting for its operator when the feed generation changes', async () => {
    await db.update(contributionState).set({ feedGeneration: sql`gen_random_uuid()`, rebuildCursor: 'requested' });
    await sendFirstTwoSetters();
    const summary = await settleAndRun();

    expect([summary.rebuildRequested, summary.rebuildPending, summary.rebuildPages]).toEqual([true, true, 0]);
    expect(summary.rebuildPhase).toBe('requested');
    const [state] = await db.select().from(contributionState);
    expect(state.rebuildCursor).toBe('requested');
    expect(await ledgerRows()).toEqual([]);
  });

  it('asks for a full rebuild when the 90-day prune deletes changes between its feed check and its change read', async () => {
    await sendFirstTwoSetters();
    await settleAndRun();
    const tickUuid = await saveThirdSetterSend(null);
    await waitForLogbookFeedHorizon();
    const holder = postgres(getWorkerDatabaseUrl(), { max: 1, onnotice: () => {} });
    try {
      let page: ReturnType<typeof runContributionPage> | undefined;
      await holder.begin(async (transaction) => {
        // Hold the cursor row so the page stops after its feed check, before its change read.
        await transaction`SELECT id FROM contribution_state WHERE id = 1 FOR UPDATE`;
        page = runContributionPage(db);
        await waitForLockWaiter();
        // What one prune batch commits: the third send's change rows, and the watermark raised over them.
        await transaction`
          WITH deleted AS (DELETE FROM logbook_changes WHERE tick_uuid = ${tickUuid} RETURNING txid, seq)
          UPDATE logbook_change_watermark SET pruned_through_txid = last.txid, pruned_through_seq = last.seq
          FROM (SELECT txid, seq FROM deleted ORDER BY txid DESC, seq DESC LIMIT 1) last`;
      });
      const summary = await page;

      expect(summary?.rebuildRequested).toBe(true);
      expect(summary?.changes).toBe(0);
      const [state] = await db.select().from(contributionState);
      expect(state.rebuildCursor).toBe(formatRebuildCursor('facts'));
    } finally {
      await holder.end({ timeout: 2 });
      await db.update(logbookChangeWatermark).set({ prunedThroughTxid: '0', prunedThroughSeq: 0n });
    }
  });

  it('keeps the facts current but writes no ledger rows while a rebuild is pending', async () => {
    await db.update(contributionState).set({ rebuildCursor: 'requested' });
    await db
      .insert(contributionDirty)
      .values({ groupKey: climberClimbGroupKey(SENDER, BOARD, CLIMBS[0]), reason: 'test' });
    await sendFirstTwoSetters();
    await saveThirdSetterSend(5);
    const pending = await settleAndRun();

    expect([pending.changes, pending.groups, pending.inserted, pending.rebuildPending]).toEqual([3, 0, 0, true]);
    expect(await ledgerRows()).toEqual([]);
    expect(await totalsByUser()).toEqual(new Map());
    const facts = await db.select().from(contributionTickFacts).where(eq(contributionTickFacts.userId, SENDER));
    expect(facts).toHaveLength(3);
    // The outbox key waits out the rebuild, so a change it may have read past is replanned after it.
    expect((await db.select().from(contributionDirty)).map((entry) => entry.groupKey)).toEqual([
      climberClimbGroupKey(SENDER, BOARD, CLIMBS[0]),
    ]);

    await finishRebuild();
    // Bucket keys replan one family: the sender's climbing weeks.
    const weeks = await senderWeeks();
    await db
      .insert(contributionDirty)
      .values(weeks.map((week) => ({ groupKey: climberWeekGroupKey(SENDER, week), reason: 'test' })));
    const resumed = await settleAndRun();
    expect(resumed.rebuildPending).toBe(false);
    expect(await ledgerRows()).toHaveLength(senderRowCount(weeks, 0));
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
    // id, uuid, user_id, board_type, climb_uuid, angle, status, quality, difficulty, created_at,
    // climbed_at and origin directly. reporting_board_id, reporting_gym_id,
    // reporting_time_precision and kilter_detached_at (which takes a tick out of the facts and
    // the blockers) have no comparison of their own: they reach the feed through updated_at,
    // which trg_boardsesh_ticks_set_updated_at bumps for them.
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
    for (const column of ['reporting_board_id', 'reporting_gym_id', 'reporting_time_precision', 'kilter_detached_at']) {
      expect(updatedAtRows[0].definition).not.toContain(`'${column}'`);
    }
  });
});
