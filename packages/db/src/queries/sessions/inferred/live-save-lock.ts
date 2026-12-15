import { acquireUserTickMutationLock } from '../../ticks/user-tick-mutation-lock';
import { inferredSessionsEnabled } from './reconcile';
import type { ReconciliationTransaction } from './window-loader';

/**
 * Take the per-user tick lock for a live `saveTick` when inferred sessions are on.
 *
 * `updateTick`, `deleteTick` and the pull importers already hold this lock before they
 * touch a tick. Without it, a live save during that climber's import reconciles a
 * window under read committed while the import's uncommitted ticks are invisible to it,
 * and the import's reconcile cannot see the new tick either. The tick can then commit
 * with no session, or the two reconciles lock the same rows in opposite orders and
 * Postgres aborts one after `deadlock_timeout` (1 s).
 *
 * Call it first in the transaction, before any row or board lock, so the global order
 * stays user lock, then rows (see `acquireUserTickMutationLock`). The lock is
 * transaction-scoped and re-entrant, so a second call in the same transaction is free.
 *
 * With the flag off, nothing reconciles and a fresh-UUID insert needs no serialising,
 * so no query is issued and a live save never waits behind an import batch.
 */
export async function lockUserTicksForInferredSessions(tx: ReconciliationTransaction, userId: string): Promise<void> {
  if (!inferredSessionsEnabled()) {
    return;
  }
  await acquireUserTickMutationLock(tx, userId);
}
