import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { applyAuroraAscents } from '@boardsesh/aurora-sync/apply-user-logbook';
import { rowsFromResult } from '@boardsesh/db/client';
import { applyClimbRatings, applyLogs, type PowerSyncOp } from '@boardsesh/kilter-sync';
import type { ConnectionContext, SyncCursorInput, SyncResult } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { syncQueries } from '../graphql/resolvers/sync/queries';
import { reconcileInferredSessionsAt } from '@boardsesh/db/queries/sessions/inferred';

// An inferred-session regroup rewrites session_id on ticks that already exist.
// trg_boardsesh_ticks_set_updated_at bumps updated_at for that, which offline
// pull needs, but the Aurora and Kilter edit guards used to read the bump as a
// climber's edit and refused every later upstream correction. Migrations 0373
// and 0374 add the trigger-owned edited_at, and the guards read
// COALESCE(edited_at, updated_at).
//
// The backend test schema applies those two migration files verbatim
// (schema-sql-recent.ts), so this drives the production triggers through the
// real reconcile and the real applyAuroraAscents / applyLogs /
// applyClimbRatings. Drop the trigger, put any guard back on bare updated_at,
// or let reconcile write a second tick column and the "accepts" cases fail.
//
// The importers also group the ticks they write (reconcileImportedTicks), so
// a tick pulled with inferred sessions on arrives already in a session. Most
// cases seed with the flag off instead: a tick synced before grouping was on,
// or one whose window the import left ungrouped, which a LATER regroup moves.
// The last describe covers the import's own grouping.

const USER_ID = 'edit-guard-regroup-user';
const AURORA_BOARD = 'tension';
const AURORA_CLIMB = 'edit-guard-regroup-aurora-climb';
const KILTER_CLIMB = 'edit-guard-regroup-kilter-climb';
const ANGLE = 40;
const noRecompute = async () => {};
const noLog = () => {};

type ApplyAuroraDb = Parameters<typeof applyAuroraAscents>[0];
type ApplyKilterDb = Parameters<typeof applyLogs>[0];

type TickRow = {
  uuid: string;
  comment: string | null;
  attempt_count: number;
  difficulty: number | null;
  session_id: string | null;
  climbed_at: string;
  updated_at: string;
  edited_at: string | null;
  aurora_synced_at: string | null;
  kilter_synced_at: string | null;
};

async function readTick(climbUuid: string): Promise<TickRow> {
  const [row] = rowsFromResult<TickRow>(
    await db.execute(sql`
      SELECT uuid, comment, attempt_count, difficulty, session_id, climbed_at::text AS climbed_at,
             updated_at::text AS updated_at, edited_at::text AS edited_at,
             aurora_synced_at::text AS aurora_synced_at, kilter_synced_at::text AS kilter_synced_at
        FROM boardsesh_ticks
       WHERE user_id = ${USER_ID} AND climb_uuid = ${climbUuid}
    `),
  );
  if (!row) {
    throw new Error(`no tick for ${climbUuid}`);
  }
  return row;
}

/**
 * Move a freshly synced tick an hour into the past, keeping updated_at equal
 * to its *_synced_at. Only bookkeeping columns change, so neither trigger
 * fires, and every later NOW() is unambiguously newer than the last sync.
 */
async function backdateLastSync(climbUuid: string): Promise<void> {
  await db.execute(sql`
    UPDATE boardsesh_ticks SET
      updated_at = updated_at - interval '1 hour',
      aurora_synced_at = aurora_synced_at - interval '1 hour',
      kilter_synced_at = kilter_synced_at - interval '1 hour'
    WHERE user_id = ${USER_ID} AND climb_uuid = ${climbUuid}
  `);
}

/** Pull with inferred sessions off, so the tick is synced but in no session yet. */
async function seedUngrouped(climbUuid: string, pull: () => Promise<void>): Promise<void> {
  delete process.env.INFERRED_SESSIONS_ENABLED;
  try {
    await pull();
  } finally {
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
  }
  expect((await readTick(climbUuid)).session_id).toBeNull();
}

/** Run the real inferred-session reconcile over the tick, which puts it in a session. */
async function regroup(climbUuid: string): Promise<string> {
  const { climbed_at: climbedAt } = await readTick(climbUuid);
  await db.transaction((tx) => reconcileInferredSessionsAt(tx, USER_ID, climbedAt));
  const { session_id: sessionId } = await readTick(climbUuid);
  if (!sessionId) {
    throw new Error(`reconcile left ${climbUuid} without a session`);
  }
  return sessionId;
}

function auroraAscent(comment: string) {
  return [
    {
      uuid: 'edit-guard-regroup-aurora-id',
      climb_uuid: AURORA_CLIMB,
      angle: ANGLE,
      is_mirror: false,
      attempt_id: 2,
      bid_count: 2,
      quality: null,
      difficulty: 21,
      is_benchmark: false,
      comment,
      climbed_at: '2026-05-01 18:22:37',
      created_at: '2026-05-01 18:25:00',
      is_listed: true,
    },
  ];
}

async function pullAurora(comment: string): Promise<void> {
  await db.transaction((tx) =>
    applyAuroraAscents(tx as unknown as ApplyAuroraDb, AURORA_BOARD, USER_ID, auroraAscent(comment), noRecompute),
  );
}

function kilterLog(attempts: number): PowerSyncOp {
  const logUuid = 'edit-guard-regroup-kilter-log';
  return {
    op_id: '1',
    op: 'PUT',
    object_type: 'logs',
    object_id: logUuid,
    data: {
      id: logUuid,
      log_uuid: logUuid,
      climb_uuid: KILTER_CLIMB,
      user_uuid: 'user-sub',
      gym_uuid: null,
      wall_uuid: null,
      product_layout_uuid: null,
      angle: ANGLE,
      flashed: 0,
      topped: 1,
      attempts,
      created_at: '2026-10-01T18:00:00.000Z',
    },
  };
}

function kilterRating(difficultyGradeId: number): PowerSyncOp {
  const ratingUuid = 'edit-guard-regroup-kilter-rating';
  return {
    op_id: '1',
    op: 'PUT',
    object_type: 'climb_ratings',
    object_id: ratingUuid,
    data: {
      id: ratingUuid,
      climb_rating_uuid: ratingUuid,
      user_uuid: 'user-sub',
      gym_uuid: null,
      wall_uuid: null,
      product_layout_uuid: null,
      climb_uuid: KILTER_CLIMB,
      angle: ANGLE,
      rating: 3,
      difficulty_grade_id: difficultyGradeId,
      comment: null,
      created_at: '2026-10-01T18:00:00.000Z',
    },
  };
}

async function pullKilterLog(attempts: number): Promise<void> {
  await db.transaction((tx) =>
    applyLogs(tx as unknown as ApplyKilterDb, USER_ID, [kilterLog(attempts)], new Map(), noLog, noRecompute),
  );
}

async function pullKilterRating(difficultyGradeId: number): Promise<void> {
  await db.transaction((tx) =>
    applyClimbRatings(
      tx as unknown as ApplyKilterDb,
      USER_ID,
      [kilterRating(difficultyGradeId)],
      new Map(),
      noLog,
      new Map(),
      noRecompute,
    ),
  );
}

afterEach(() => {
  delete process.env.INFERRED_SESSIONS_ENABLED;
});

beforeEach(async () => {
  process.env.INFERRED_SESSIONS_ENABLED = 'true';
  // The shared setup does not clear these between tests in one file.
  await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${USER_ID}`);
  await db.execute(sql`DELETE FROM board_climb_ratings WHERE user_id = ${USER_ID}`);
  await db.execute(sql`DELETE FROM board_sessions WHERE created_by_user_id = ${USER_ID}`);
  await db.execute(sql`
    INSERT INTO users (id, email, name, created_at, updated_at)
    VALUES (${USER_ID}, ${USER_ID + '@test.com'}, 'Regroup Tester', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
    VALUES (${AURORA_CLIMB}, ${AURORA_BOARD}, 1, 'test-setter', 'Regroup Climb', 'p1r1', 1, false, true, 0, 100, 0, 150, '2024-01-01')
    ON CONFLICT (uuid) DO NOTHING
  `);
});

describe('Aurora edit guard and session regroups (real triggers)', () => {
  it('accepts the next upstream correction after a session-only change', async () => {
    await seedUngrouped(AURORA_CLIMB, () => pullAurora('crimpy'));
    await backdateLastSync(AURORA_CLIMB);
    const sessionId = await regroup(AURORA_CLIMB);

    await pullAurora('slopey');

    const tick = await readTick(AURORA_CLIMB);
    expect(tick.comment).toBe('slopey');
    expect(tick.session_id).toBe(sessionId);
  });

  it('still refuses an upstream correction after a real edit, even once regrouped', async () => {
    await seedUngrouped(AURORA_CLIMB, () => pullAurora('crimpy'));
    await backdateLastSync(AURORA_CLIMB);
    await db.execute(sql`
      UPDATE boardsesh_ticks SET comment = 'my beta' WHERE user_id = ${USER_ID} AND climb_uuid = ${AURORA_CLIMB}
    `);
    await regroup(AURORA_CLIMB);

    await pullAurora('slopey');

    expect((await readTick(AURORA_CLIMB)).comment).toBe('my beta');
  });
});

describe('Kilter edit guards and session regroups (real triggers)', () => {
  it('accepts the next upstream log correction after a session-only change', async () => {
    await seedUngrouped(KILTER_CLIMB, () => pullKilterLog(3));
    await backdateLastSync(KILTER_CLIMB);
    await regroup(KILTER_CLIMB);

    await pullKilterLog(5);

    expect((await readTick(KILTER_CLIMB)).attempt_count).toBe(5);
  });

  it('still copies the climber’s Kilter grade onto a regrouped tick', async () => {
    await seedUngrouped(KILTER_CLIMB, () => pullKilterLog(3));
    await backdateLastSync(KILTER_CLIMB);
    await regroup(KILTER_CLIMB);

    await pullKilterRating(22);

    expect((await readTick(KILTER_CLIMB)).difficulty).toBe(22);
  });

  it('still refuses an upstream log correction after a real edit, even once regrouped', async () => {
    await seedUngrouped(KILTER_CLIMB, () => pullKilterLog(3));
    await backdateLastSync(KILTER_CLIMB);
    await db.execute(sql`
      UPDATE boardsesh_ticks SET attempt_count = 7 WHERE user_id = ${USER_ID} AND climb_uuid = ${KILTER_CLIMB}
    `);
    await regroup(KILTER_CLIMB);

    await pullKilterLog(5);

    expect((await readTick(KILTER_CLIMB)).attempt_count).toBe(7);
  });
});

describe('offline pull and session regroups', () => {
  const context = {
    connectionId: 'edit-guard-regroup',
    isAuthenticated: true,
    userId: USER_ID,
    sessionId: null,
    controllerId: null,
    controllerApiKey: null,
  } as unknown as ConnectionContext;
  const pullTicks = (cursor: SyncCursorInput | null) =>
    syncQueries.syncTicks(undefined, { cursor, limit: 500 }, context) as Promise<SyncResult>;

  it('ships a session-only change past the device cursor, without moving edited_at past the sync', async () => {
    await seedUngrouped(KILTER_CLIMB, () => pullKilterLog(3));
    await backdateLastSync(KILTER_CLIMB);
    const before = await readTick(KILTER_CLIMB);
    const firstPage = await pullTicks(null);
    expect(firstPage.documents).toHaveLength(1);

    const sessionId = await regroup(KILTER_CLIMB);

    const after = await readTick(KILTER_CLIMB);
    expect(Date.parse(after.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
    // Carried forward from the pre-bump updated_at, not stamped NOW().
    expect(after.edited_at).toBe(before.updated_at);
    const nextPage = await pullTicks(firstPage.cursor);
    expect(nextPage.documents).toEqual([expect.objectContaining({ uuid: before.uuid, session_id: sessionId })]);
  });
});

describe('a tick a regroup bumped before 0374', () => {
  /**
   * Recreate the frozen state 0374 found in production: updated_at moved past
   * the last sync with edited_at still NULL. The repair setting stops the
   * edited_at trigger, and updated_at alone is outside the updated_at trigger's
   * list, so the written value sticks.
   */
  async function bumpLikeBefore0374(climbUuid: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
      await tx.execute(sql`
        UPDATE boardsesh_ticks SET updated_at = updated_at + interval '30 minutes'
        WHERE user_id = ${USER_ID} AND climb_uuid = ${climbUuid}
      `);
    });
  }

  it('stays frozen through a later regroup, and the repair setting thaws it without re-shipping', async () => {
    await seedUngrouped(AURORA_CLIMB, () => pullAurora('crimpy'));
    await backdateLastSync(AURORA_CLIMB);
    await bumpLikeBefore0374(AURORA_CLIMB);
    const bumped = await readTick(AURORA_CLIMB);
    expect(bumped.edited_at).toBeNull();

    // The regroup copies the false edit time forward; no backfill can see past it.
    await regroup(AURORA_CLIMB);
    const regrouped = await readTick(AURORA_CLIMB);
    expect(regrouped.edited_at).toBe(bumped.updated_at);
    await pullAurora('slopey');
    expect((await readTick(AURORA_CLIMB)).comment).toBe('crimpy');

    // What the repair script writes: edited_at back to the last sync.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
      await tx.execute(sql`
        UPDATE boardsesh_ticks SET edited_at = aurora_synced_at
        WHERE user_id = ${USER_ID} AND climb_uuid = ${AURORA_CLIMB}
      `);
    });
    expect((await readTick(AURORA_CLIMB)).updated_at).toBe(regrouped.updated_at);

    await pullAurora('slopey');
    expect((await readTick(AURORA_CLIMB)).comment).toBe('slopey');
  });
});

describe('an import that groups the ticks it writes', () => {
  // The grouping is a session-only change on the row the import just wrote, so
  // edited_at pins that row's updated_at: the same value as its sync time.
  it('leaves the Aurora guard open for the next correction', async () => {
    await pullAurora('crimpy');
    const grouped = await readTick(AURORA_CLIMB);
    expect(grouped.session_id).not.toBeNull();
    expect(grouped.edited_at).toBe(grouped.aurora_synced_at);

    await pullAurora('slopey');

    expect((await readTick(AURORA_CLIMB)).comment).toBe('slopey');
  });

  it('leaves the Kilter guard open for the next correction', async () => {
    await pullKilterLog(3);
    const grouped = await readTick(KILTER_CLIMB);
    expect(grouped.session_id).not.toBeNull();
    expect(grouped.edited_at).toBe(grouped.kilter_synced_at);

    await pullKilterLog(5);

    expect((await readTick(KILTER_CLIMB)).attempt_count).toBe(5);
  });
});
