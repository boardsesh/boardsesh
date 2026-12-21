import { GraphQLError } from 'graphql';
import { sql } from 'drizzle-orm';
import { acquireUserTickMutationLock, climbOpinionWritesEnabled } from '@boardsesh/db/queries';
import { inferredSessionsEnabled } from '@boardsesh/db/queries/sessions/inferred';
import { getPostgresErrorCode } from '../../../utils/postgres-errors';
import { logger } from '../../../utils/logger';

/**
 * How long a live tick mutation waits for the climber's tick lock before giving up.
 *
 * The lock is also held by imports and pull batches for the same climber, a whole
 * Aurora JSON export included, so the wait has no natural bound. Unbounded, a blocked
 * save keeps one of the backend's five pooled connections parked in a lock wait
 * (`DEFAULT_POOL_MAX`, packages/db/src/client/postgres.ts), and the client replays the
 * same uuid after its own deadline and parks a second one.
 *
 * 5 s sits well under both client deadlines (20 s interactive, 30 s offline outbox,
 * packages/mobile/src/lib/graphql/request-gate.ts), so the resolver answers before the
 * client gives up and replays: at most one waiting request per climber at a time. It is
 * long enough for a routine pull batch or feed fan-out to commit, so ordinary overlap
 * still succeeds on the first try. A longer holder gets {@link TICK_LOCK_BUSY_CODE},
 * which the outbox retries with backoff; the client-generated uuid makes the replay safe.
 */
export const LIVE_TICK_LOCK_TIMEOUT_MS = 5_000;

/**
 * The GraphQL code for "this climber's logbook is busy, try again". It is not in the
 * outbox's permanent list (`PERMANENT_GRAPHQL_ERROR_CODES`,
 * packages/shared/offline-sync/src/mutation-queue/error-classification.ts), so the
 * drainer keeps the write queued and retries it.
 */
export const TICK_LOCK_BUSY_CODE = 'TICK_LOCK_BUSY';

/** A wait longer than this is logged, so production shows what the lock really costs. */
const SLOW_LOCK_WAIT_MS = 1_000;

type LockTransaction = Parameters<typeof acquireUserTickMutationLock>[0];

/**
 * Take the per-user tick lock for a live mutation (saveTick, updateTick, deleteTick),
 * waiting at most {@link LIVE_TICK_LOCK_TIMEOUT_MS}.
 *
 * Call it first in the transaction, before any row or board lock: the global order is
 * user lock, then rows (see `acquireUserTickMutationLock`). `lock_timeout` is set only
 * around the lock and put back afterwards, so the row locks the mutation takes next
 * keep the session's normal timeout. Importers and pull batches call
 * `acquireUserTickMutationLock` directly and wait as long as it takes: they run in the
 * background, a failed batch would only be retried later, and nobody is waiting on a
 * screen for them.
 */
export async function lockTicksForLiveMutation(tx: LockTransaction, userId: string): Promise<void> {
  const startedAt = Date.now();
  await tx.execute(sql`SET LOCAL lock_timeout = ${sql.raw(`'${LIVE_TICK_LOCK_TIMEOUT_MS}ms'`)}`);
  try {
    await acquireUserTickMutationLock(tx, userId);
  } catch (error) {
    if (getPostgresErrorCode(error) === '55P03') {
      logger.warn(`[tickLock] gave up after ${LIVE_TICK_LOCK_TIMEOUT_MS} ms waiting for user=${userId}`);
      throw new GraphQLError('Your logbook is busy syncing. Please try again in a moment.', {
        extensions: { code: TICK_LOCK_BUSY_CODE },
      });
    }
    throw error;
  }
  await tx.execute(sql`SET LOCAL lock_timeout TO DEFAULT`);
  const waitedMs = Date.now() - startedAt;
  if (waitedMs > SLOW_LOCK_WAIT_MS) {
    logger.warn(`[tickLock] waited ${waitedMs} ms for user=${userId}`);
  }
}

/**
 * A live save must serialize with imports while grouping sessions or writing opinions.
 *
 * Without it, a save during that climber's import groups its window under read
 * committed while the import's ticks are still uncommitted, so the new tick can commit
 * with no session, or the two groupings lock the same rows in opposite orders and one
 * is aborted as a deadlock. Current opinions share the same per-user lock so a
 * repeat cannot race an import, history backfill or last-tick withdrawal. A fresh
 * insert can skip the lock only when both features are off.
 */
export async function lockTicksForLiveSave(tx: LockTransaction, userId: string): Promise<void> {
  if (!inferredSessionsEnabled() && !climbOpinionWritesEnabled()) {
    return;
  }
  await lockTicksForLiveMutation(tx, userId);
}

/** The tick or a board it touches changed between the snapshot and the locked write. */
export class TickMutationSurfaceChangedError extends Error {}

export async function retryTickMutationOnChangedSurface<T>(operation: () => Promise<T>): Promise<T> {
  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof TickMutationSurfaceChangedError)) {
        throw error;
      }
      if (attempt === maxAttempts) {
        throw new GraphQLError('The tick or board changed while saving. Please try again.', {
          extensions: { code: 'TICK_CHANGED_RETRY' },
        });
      }
    }
  }
  throw new GraphQLError('The tick or board changed while saving. Please try again.', {
    extensions: { code: 'TICK_CHANGED_RETRY' },
  });
}
