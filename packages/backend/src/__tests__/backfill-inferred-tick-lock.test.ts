import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import * as dbSchema from '@boardsesh/db/schema';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import { reconcileInferredSessions } from '@boardsesh/db/queries/sessions/inferred';
import { db } from '../db/client';
import { parseArgs, runBackfill } from '../scripts/backfill-inferred-sessions';
import { logger } from '../utils/logger';
import { MINUTE, inferredSessionClimber } from './helpers/inferred-session-climber';
import { settlesWithin, waitForTickLockWaiter } from './helpers/tick-lock-contention';

/**
 * The backfill takes the climber's tick lock before it reconciles a window, like every
 * live writer that groups sessions. A live save or import therefore never races it for
 * the same anchor, and a window that waited behind one is retried on a fresh snapshot.
 */

const USER_ID = 'inf-backfill-lock-user';
const climber = inferredSessionClimber(USER_ID);
const BASE = Date.UTC(2026, 4, 14, 18);

const iso = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');

/**
 * Stand in for a live save that groups: take the lock, write a tick into the run,
 * group the run, then stay open until `commit` is called.
 */
async function openGroupingWriter(climbedAtMs: number) {
  let commit!: () => void;
  const commitRequested = new Promise<void>((resolve) => {
    commit = resolve;
  });
  let signalHeld!: () => void;
  const lockHeld = new Promise<void>((resolve) => {
    signalHeld = resolve;
  });
  const committed = db.transaction(async (tx) => {
    await acquireUserTickMutationLock(tx, USER_ID);
    await tx.insert(dbSchema.boardseshTicks).values({
      uuid: uuidv4(),
      userId: USER_ID,
      boardType: 'kilter',
      climbUuid: `${USER_ID}-climb`,
      angle: 40,
      status: 'send',
      attemptCount: 1,
      climbedAt: iso(climbedAtMs),
    });
    await reconcileInferredSessions(tx, USER_ID, new Date(climbedAtMs));
    signalHeld();
    await commitRequested;
  });
  await lockHeld;
  return { commit, committed };
}

describe('backfill and the per-user tick lock', () => {
  beforeEach(async () => {
    await climber.cleanup();
    await climber.seed();
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
  });

  afterEach(() => {
    delete process.env.INFERRED_SESSIONS_ENABLED;
  });

  afterAll(async () => {
    await climber.removeFixtures();
  });

  it('waits for a live writer that holds the lock, then leaves one session', async () => {
    await climber.insertTick(BASE);
    await climber.insertTick(BASE + 20 * MINUTE);
    const writer = await openGroupingWriter(BASE + 40 * MINUTE);

    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    let backfillSettled = false;
    const backfill = runBackfill(parseArgs(['--user', USER_ID, '--apply'])).finally(() => {
      backfillSettled = true;
    });
    try {
      await waitForTickLockWaiter(USER_ID);
      expect(backfillSettled).toBe(false);
    } finally {
      writer.commit();
      await writer.committed;
    }
    try {
      // The window's snapshot predates the writer's commit, so it is retried after a
      // 40001 and must still finish without a failed climber.
      expect(await settlesWithin(backfill, 10_000)).toBe(0);
    } finally {
      warn.mockRestore();
    }

    const sessionIds = (await climber.ticks()).map((tick) => tick.sessionId);
    expect(sessionIds).toHaveLength(3);
    expect(sessionIds[0]).not.toBeNull();
    expect(new Set(sessionIds).size).toBe(1);
    expect(await climber.sessions()).toHaveLength(1);
  });
});
