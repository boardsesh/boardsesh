import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import { applyAuroraAscents } from '@boardsesh/aurora-sync/apply-user-logbook';
import { rowsFromResult } from '@boardsesh/db/client';
import { applyClimbRatings, applyLogs, type PowerSyncOp } from '@boardsesh/kilter-sync';
import type { ConnectionContext, SyncCursorInput, SyncResult } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { syncQueries } from '../graphql/resolvers/sync/queries';

// An inferred-session regroup rewrites session_id on ticks that already exist.
// trg_boardsesh_ticks_set_updated_at bumps updated_at for that, which offline
// pull needs, but the Aurora and Kilter edit guards used to read the bump as a
// climber's edit and refused every later upstream correction. Migrations 0373
// and 0374 add the trigger-owned edited_at, and the guards read
// COALESCE(edited_at, updated_at).
//
// The backend test schema applies those two migration files verbatim
// (schema-sql-recent.ts), so this drives the production triggers through the
// real applyAuroraAscents / applyLogs / applyClimbRatings. Drop the trigger or
// put any guard back on bare updated_at and the "accepts" cases fail.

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
  updated_at: string;
  edited_at: string | null;
};

async function readTick(climbUuid: string): Promise<TickRow> {
  const [row] = rowsFromResult<TickRow>(
    await db.execute(sql`
      SELECT uuid, comment, attempt_count, difficulty, session_id,
             updated_at::text AS updated_at, edited_at::text AS edited_at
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

async function insertSession(sessionId: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO board_sessions (id, board_path, created_by_user_id, status)
    VALUES (${sessionId}, 'kilter/1/10/1/40', ${USER_ID}, 'ended')
  `);
}

/** What the inferred-session reconcile writes: session_id and nothing else. */
async function regroup(climbUuid: string, sessionId: string): Promise<void> {
  await insertSession(sessionId);
  await db.execute(sql`
    UPDATE boardsesh_ticks SET session_id = ${sessionId}
    WHERE user_id = ${USER_ID} AND climb_uuid = ${climbUuid}
  `);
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

beforeEach(async () => {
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
    await pullAurora('crimpy');
    await backdateLastSync(AURORA_CLIMB);
    await regroup(AURORA_CLIMB, 'edit-guard-regroup-session-a1');

    await pullAurora('slopey');

    const tick = await readTick(AURORA_CLIMB);
    expect(tick.comment).toBe('slopey');
    expect(tick.session_id).toBe('edit-guard-regroup-session-a1');
  });

  it('still refuses an upstream correction after a real edit, even once regrouped', async () => {
    await pullAurora('crimpy');
    await backdateLastSync(AURORA_CLIMB);
    await db.execute(sql`
      UPDATE boardsesh_ticks SET comment = 'my beta' WHERE user_id = ${USER_ID} AND climb_uuid = ${AURORA_CLIMB}
    `);
    await regroup(AURORA_CLIMB, 'edit-guard-regroup-session-a2');

    await pullAurora('slopey');

    expect((await readTick(AURORA_CLIMB)).comment).toBe('my beta');
  });
});

describe('Kilter edit guards and session regroups (real triggers)', () => {
  it('accepts the next upstream log correction after a session-only change', async () => {
    await pullKilterLog(3);
    await backdateLastSync(KILTER_CLIMB);
    await regroup(KILTER_CLIMB, 'edit-guard-regroup-session-k1');

    await pullKilterLog(5);

    expect((await readTick(KILTER_CLIMB)).attempt_count).toBe(5);
  });

  it('still copies the climber’s Kilter grade onto a regrouped tick', async () => {
    await pullKilterLog(3);
    await backdateLastSync(KILTER_CLIMB);
    await regroup(KILTER_CLIMB, 'edit-guard-regroup-session-k2');

    await pullKilterRating(22);

    expect((await readTick(KILTER_CLIMB)).difficulty).toBe(22);
  });

  it('still refuses an upstream log correction after a real edit, even once regrouped', async () => {
    await pullKilterLog(3);
    await backdateLastSync(KILTER_CLIMB);
    await db.execute(sql`
      UPDATE boardsesh_ticks SET attempt_count = 7 WHERE user_id = ${USER_ID} AND climb_uuid = ${KILTER_CLIMB}
    `);
    await regroup(KILTER_CLIMB, 'edit-guard-regroup-session-k3');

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
    await pullKilterLog(3);
    await backdateLastSync(KILTER_CLIMB);
    const before = await readTick(KILTER_CLIMB);
    const firstPage = await pullTicks(null);
    expect(firstPage.documents).toHaveLength(1);

    await regroup(KILTER_CLIMB, 'edit-guard-regroup-session-o1');

    const after = await readTick(KILTER_CLIMB);
    expect(Date.parse(after.updated_at)).toBeGreaterThan(Date.parse(before.updated_at));
    // Carried forward from the pre-bump updated_at, not stamped NOW().
    expect(after.edited_at).toBe(before.updated_at);
    const nextPage = await pullTicks(firstPage.cursor);
    expect(nextPage.documents).toEqual([
      expect.objectContaining({ uuid: before.uuid, session_id: 'edit-guard-regroup-session-o1' }),
    ]);
  });
});
