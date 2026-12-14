import type { OfflineDatabase, SqlExecutor } from '../database';
import { hasPurgeLanded, isSigningOut, type PurgeToken } from '../mutation-queue/drainer';
import { applyBusyTimeout, OFFLINE_DB_BUSY_TIMEOUT_MS } from '../db/pragmas';
import { runCoordinatedWrite } from '../db/write-coordinator';
import { OFFLINE_BACKGROUND_WRITE_BUDGET_MS } from '../db/write-retry';
import { isDatabaseLockedError } from '../db/lock-errors';

/**
 * Backoff before re-attempting a batch's `BEGIN EXCLUSIVE` that lost the lock
 * race outright (issue #4310).
 *
 * Batching turns the import from the lock's sole owner into a repeat contender:
 * one acquisition becomes ~143 against writers that genuinely exist — every tick
 * and favorite, plus a `removeBoardScopeData` for a DIFFERENT layout, which this
 * scope's purge guard does not cover and which scope-teardown.ts's own header
 * says "runs for seconds on a 40k-climb layout", i.e. longer than the import
 * connection's 5s `busy_timeout`. Throwing a whole 103 MB import away for one
 * lost race would be worse than the mega-transaction this replaces, so a lock
 * failure gets a short ladder before it becomes an import failure at all. What
 * happens if the ladder is also exhausted is `classifyBootstrapFailure`'s job:
 * a lock-shaped import failure is NOT charged to the structural budget.
 */
const IMPORT_LOCK_RETRY_DELAYS_MS = [250, 750, 2000] as const;

/**
 * Thrown when a sign-out wipe starts (or fully completes) mid-import. The
 * current transaction rolls back. Earlier batches may remain, without a
 * checkpoint. The pull client treats this as a bail-out (mirrors syncTable).
 */
export class SnapshotWipedError extends Error {
  constructor() {
    super('snapshot bootstrap aborted: local data wipe in progress');
    this.name = 'SnapshotWipedError';
  }
}

/**
 * Queue only one transaction at a time on the owning database. The attached
 * artifact lives on txn, a private connection that stays open between batches.
 * Only failed acquisitions may retry. A body or COMMIT failure must escape
 * unchanged, and the lock must be released before a waiting tick starts.
 */
export async function runSnapshotTransaction(
  context: {
    db: OfflineDatabase;
    txn: SqlExecutor;
    site: 'snapshot-import' | 'snapshot-grades';
    startToken: PurgeToken;
    purgeKey: string;
    sleep: (ms: number) => Promise<void>;
  },
  write: () => Promise<void>,
): Promise<{ waitMs: number; heldMs: number }> {
  const { db, txn, site, startToken, purgeKey, sleep } = context;
  const acquireFrom = Date.now();
  const deadlineMs = acquireFrom + OFFLINE_BACKGROUND_WRITE_BUDGET_MS;
  for (let attempt = 0; ; attempt += 1) {
    let acquired = false;
    try {
      return await runCoordinatedWrite(
        db,
        { site, priority: 'background', deadlineMs, timeoutMs: OFFLINE_DB_BUSY_TIMEOUT_MS },
        async (remainingMs) => {
          await applyBusyTimeout(txn, remainingMs);
          await txn.execAsync('BEGIN EXCLUSIVE');
          acquired = true;
          const heldFrom = Date.now();
          try {
            // A purge latches before its DELETE takes the lock. Check inside
            // every transaction so a purge that won cannot be undone by us.
            if (isSigningOut() || hasPurgeLanded(startToken, purgeKey)) {
              throw new SnapshotWipedError();
            }
            await write();
            await txn.execAsync('COMMIT');
          } catch (error) {
            // The outer task restores BEGIN for expo's unconditional ROLLBACK.
            await txn.execAsync('ROLLBACK').catch(() => {});
            throw error;
          }
          return { waitMs: heldFrom - acquireFrom, heldMs: Date.now() - heldFrom };
        },
      );
    } catch (error) {
      const delayMs = IMPORT_LOCK_RETRY_DELAYS_MS[attempt];
      if (acquired || delayMs === undefined || !isDatabaseLockedError(error) || Date.now() + delayMs >= deadlineMs) {
        throw error;
      }
      await sleep(delayMs);
    }
  }
}
