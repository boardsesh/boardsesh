import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { sql, eq, inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import { reconcileImportedTicks } from '@boardsesh/db/queries/sessions/inferred';
import {
  LIVE_TICK_LOCK_TIMEOUT_MS,
  TICK_LOCK_BUSY_CODE,
  lockTicksForLiveMutation,
} from '../graphql/resolvers/ticks/tick-mutation-concurrency';
import { saveLiveTick as saveTickFor, settlesWithin, waitForTickLockWaiter } from './helpers/tick-lock-contention';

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

const iso = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');
const saveLiveTick = (userId: string, climbedAtMs: number) => saveTickFor(userId, 'kilter', CLIMB_UUID, climbedAtMs);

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

async function sessionIdsOf(userId: string) {
  const ticks = await db
    .select({ sessionId: dbSchema.boardseshTicks.sessionId })
    .from(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.userId, userId));
  return ticks.map((tick) => tick.sessionId);
}

describe('saveTick and the per-user tick lock (real DB)', () => {
  beforeEach(async () => {
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', undefined);
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
    await cleanup();
    await seedFixtures();
  });

  // Per test: vitest reuses workers across files, so a skipped afterAll would leave
  // reconciliation on for the next suite.
  afterEach(() => {
    vi.unstubAllEnvs();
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

  it('answers TICK_LOCK_BUSY after the lock timeout and writes nothing', async () => {
    const importBatch = await openImportBatch();
    const startedAt = Date.now();
    try {
      await expect(saveLiveTick(IMPORTING_CLIMBER, BASE + 40 * MINUTE)).rejects.toMatchObject({
        extensions: { code: TICK_LOCK_BUSY_CODE },
      });
    } finally {
      importBatch.commit();
      await importBatch.committed;
    }
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(LIVE_TICK_LOCK_TIMEOUT_MS - 100);
    expect(await sessionIdsOf(IMPORTING_CLIMBER)).toHaveLength(2);
  }, 15_000);

  it('puts lock_timeout back once it holds the lock', async () => {
    const [before, during] = await db.transaction(async (tx) => {
      const readTimeout = async () =>
        Array.from(await tx.execute<{ timeout: string }>(sql`SELECT current_setting('lock_timeout') AS timeout`))[0]
          .timeout;
      const initial = await readTimeout();
      await lockTicksForLiveMutation(tx, IMPORTING_CLIMBER);
      return [initial, await readTimeout()];
    });
    expect(during).toBe(before);
  });

  it('waits for imports when only climb opinion writes are enabled', async () => {
    const importBatch = await openImportBatch();
    delete process.env.INFERRED_SESSIONS_ENABLED;
    vi.stubEnv('BOARDSESH_CLIMB_OPINIONS', 'write');
    const liveSave = saveLiveTick(IMPORTING_CLIMBER, BASE + 40 * MINUTE);
    try {
      await waitForTickLockWaiter(IMPORTING_CLIMBER);
    } finally {
      importBatch.commit();
      await importBatch.committed;
    }
    await settlesWithin(liveSave, 5_000);
    expect(await sessionIdsOf(IMPORTING_CLIMBER)).toHaveLength(3);
  });

  it('takes no lock when inferred sessions and opinion writes are both off', async () => {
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
