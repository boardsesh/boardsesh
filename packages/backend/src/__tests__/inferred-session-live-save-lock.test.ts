import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { sql, eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import { reconcileImportedTicks } from '@boardsesh/db/queries/sessions/inferred';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

/**
 * A live saveTick takes the same per-user tick lock as the importers while inferred
 * sessions are on, so a tick logged during that climber's import waits for the import
 * batch to commit and then joins its session, instead of committing without one or
 * deadlocking against the import's own grouping.
 */

const IMPORTING_CLIMBER = 'live-lock-importing';
const OTHER_CLIMBER = 'live-lock-other';
const CLIMB_UUID = 'live-lock-climb';
const MINUTE = 60 * 1000;
const BASE = Date.UTC(2026, 4, 12, 18, 0, 0);
/** `USER_TICK_MUTATION_LOCK_SEED` in packages/db/src/queries/ticks/user-tick-mutation-lock.ts. */
const USER_TICK_LOCK_SEED = 0x5449434b;

const iso = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');

async function seedFixtures() {
  for (const userId of [IMPORTING_CLIMBER, OTHER_CLIMBER]) {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${userId}, ${userId + '@test.com'}, 'Live Lock Climber', now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
  await db.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
    VALUES (${CLIMB_UUID}, 'kilter', 1, 'test-setter', 'Live Lock Climb', 'p1r1', 1, false, true, 0, 100, 0, 150, '2024-01-01')
    ON CONFLICT (uuid) DO NOTHING
  `);
}

async function cleanup() {
  const climbers = [IMPORTING_CLIMBER, OTHER_CLIMBER];
  await db.delete(dbSchema.boardseshTicks).where(inArray(dbSchema.boardseshTicks.userId, climbers));
  await db.delete(dbSchema.boardSessions).where(inArray(dbSchema.boardSessions.createdByUserId, climbers));
}

function saveLiveTick(userId: string, climbedAtMs: number) {
  return tickMutations.saveTick(
    null,
    {
      input: {
        boardType: 'kilter',
        climbUuid: CLIMB_UUID,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date(climbedAtMs).toISOString(),
      },
    },
    { connectionId: 'live-save-lock', isAuthenticated: true, userId },
  );
}

/**
 * Start an import batch for {@link IMPORTING_CLIMBER} that takes the user tick lock,
 * writes and groups two ticks, then stays open until `commit` is called.
 */
async function openImportBatch() {
  let commit!: () => void;
  const commitRequested = new Promise<void>((resolve) => {
    commit = resolve;
  });
  let holdingLock!: () => void;
  const lockHeld = new Promise<void>((resolve) => {
    holdingLock = resolve;
  });
  const importedTimes = [BASE, BASE + 20 * MINUTE].map(iso);
  const committed = db.transaction(async (tx) => {
    await acquireUserTickMutationLock(tx, IMPORTING_CLIMBER);
    await tx.insert(dbSchema.boardseshTicks).values(
      importedTimes.map((climbedAt) => ({
        uuid: uuidv4(),
        userId: IMPORTING_CLIMBER,
        boardType: 'kilter',
        climbUuid: CLIMB_UUID,
        angle: 40,
        status: 'send' as const,
        attemptCount: 1,
        climbedAt,
        origin: 'kilter_pull' as const,
      })),
    );
    await reconcileImportedTicks(tx, IMPORTING_CLIMBER, importedTimes);
    holdingLock();
    await commitRequested;
  });
  await lockHeld;
  return { commit, committed };
}

/** Wait until some backend is queued on this climber's tick lock. */
async function waitForTickLockWaiter(userId: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const rows = await db.execute<{ waiting: number }>(sql`
      SELECT count(*)::int AS waiting FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
        AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${userId}, ${USER_TICK_LOCK_SEED}::bigint)
    `);
    if (Array.from(rows)[0]?.waiting > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`nothing queued on the tick lock for ${userId}`);
}

async function settlesWithin<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still blocked after ${milliseconds} ms`)), milliseconds);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function sessionIdsOf(userId: string) {
  const ticks = await db
    .select({ sessionId: dbSchema.boardseshTicks.sessionId })
    .from(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.userId, userId));
  return ticks.map((tick) => tick.sessionId);
}

describe('saveTick and the per-user tick lock (real DB)', () => {
  beforeEach(async () => {
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
    await cleanup();
    await seedFixtures();
  });

  // Per test: vitest reuses workers across files, so a skipped afterAll would leave
  // reconciliation on for the next suite.
  afterEach(() => {
    delete process.env.INFERRED_SESSIONS_ENABLED;
  });

  afterAll(async () => {
    await cleanup();
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${CLIMB_UUID}`);
    await db.execute(sql`DELETE FROM users WHERE id IN (${IMPORTING_CLIMBER}, ${OTHER_CLIMBER})`);
  });

  it('waits for the import batch, then joins its session', async () => {
    const importBatch = await openImportBatch();
    let saveSettled = false;
    const liveSave = saveLiveTick(IMPORTING_CLIMBER, BASE + 40 * MINUTE).finally(() => {
      saveSettled = true;
    });

    try {
      await waitForTickLockWaiter(IMPORTING_CLIMBER);
      expect(saveSettled).toBe(false);
    } finally {
      importBatch.commit();
      await importBatch.committed;
    }
    await settlesWithin(liveSave, 5_000);

    const sessionIds = await sessionIdsOf(IMPORTING_CLIMBER);
    expect(sessionIds).toHaveLength(3);
    expect(sessionIds[0]).not.toBeNull();
    expect(new Set(sessionIds).size).toBe(1);
  });

  it('does not wait on another climber’s import', async () => {
    const importBatch = await openImportBatch();
    try {
      await settlesWithin(saveLiveTick(OTHER_CLIMBER, BASE + 40 * MINUTE), 5_000);
      const sessionIds = await sessionIdsOf(OTHER_CLIMBER);
      expect(sessionIds).toHaveLength(1);
      expect(sessionIds[0]).not.toBeNull();
    } finally {
      importBatch.commit();
      await importBatch.committed;
    }
  });

  it('takes no lock while inferred sessions are off', async () => {
    const importBatch = await openImportBatch();
    try {
      delete process.env.INFERRED_SESSIONS_ENABLED;
      await settlesWithin(saveLiveTick(IMPORTING_CLIMBER, BASE + 40 * MINUTE), 5_000);
    } finally {
      importBatch.commit();
      await importBatch.committed;
    }
  });
});
