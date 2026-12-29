import type { OfflineDatabase, SqlExecutor } from '../database';
import { capturePurgeToken, hasPurgeLanded, isSigningOut, type PurgeToken } from '../mutation-queue/drainer';
import { applyBusyTimeout, OFFLINE_DB_BUSY_TIMEOUT_MS } from '../db/pragmas';
import { runCoordinatedWrite } from '../db/write-coordinator';
import { OFFLINE_BACKGROUND_WRITE_BUDGET_MS } from '../db/write-retry';
import { isDatabaseLockedError } from '../db/lock-errors';
import { stopWithHold } from '../db/stop-with-hold';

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
 * Thrown when the background hold an import ran under ends: the OS is about to
 * suspend the process, and a statement dispatched as that happens crashes in
 * expo-sqlite (Sentry BOARDSESH-AN). Not a failure. No checkpoint is written, no
 * retry budget is spent, and the downloaded artifact is kept for the next cycle.
 */
export class SnapshotYieldedError extends Error {
  constructor() {
    super('snapshot bootstrap paused: the background hold ended');
    this.name = 'SnapshotYieldedError';
  }
}

export type SnapshotImportGuard = {
  startToken: PurgeToken;
  purgeKey: string;
  /** Has this board's background hold ended with the app still in the background? */
  holdLapsed?: () => boolean;
};

/** Read after the integrity checks and around every transaction. A wipe comes first. */
export function assertImportMayContinue({ startToken, purgeKey, holdLapsed }: SnapshotImportGuard): void {
  if (isSigningOut() || hasPurgeLanded(startToken, purgeKey)) {
    throw new SnapshotWipedError();
  }
  if (holdLapsed?.()) {
    throw new SnapshotYieldedError();
  }
}

/** Take an import's guard. Call before its FIRST await, so a wipe that completes during one is caught. */
export function beginSnapshotImport(purgeKey: string, holdLapsed?: () => boolean): SnapshotImportGuard {
  const guard = { startToken: capturePurgeToken(), purgeKey, holdLapsed };
  assertImportMayContinue(guard);
  return guard;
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
    guard: SnapshotImportGuard;
    sleep: (ms: number) => Promise<void>;
  },
  write: () => Promise<void>,
): Promise<{ waitMs: number; heldMs: number }> {
  const { db, txn, site, guard, sleep } = context;
  const acquireFrom = Date.now();
  const deadlineMs = acquireFrom + OFFLINE_BACKGROUND_WRITE_BUDGET_MS;
  for (let attempt = 0; ; attempt += 1) {
    let acquired = false;
    try {
      // Before the lock too: an ended hold must not open another transaction.
      assertImportMayContinue(guard);
      return await runCoordinatedWrite(
        db,
        { site, priority: 'background', deadlineMs, timeoutMs: OFFLINE_DB_BUSY_TIMEOUT_MS },
        async (remainingMs) => {
          // Again once admitted: the hold may have ended while this waited in line.
          assertImportMayContinue(guard);
          await applyBusyTimeout(txn, remainingMs);
          await txn.execAsync('BEGIN EXCLUSIVE');
          acquired = true;
          const heldFrom = Date.now();
          try {
            // A purge latches before its DELETE takes the lock. Check inside
            // every transaction so a purge that won cannot be undone by us.
            assertImportMayContinue(guard);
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

/**
 * Runs an import on a private connection with the artifact attached. `task`
 * starts in autocommit and drives its own transactions.
 *
 * Once the import's hold ends the connection takes no statement but ROLLBACK:
 * not the empty BEGIN below, and not the DETACH. Closing the connection, which
 * follows, detaches the artifact.
 */
export async function withImportConnection(
  artifact: { db: OfflineDatabase; filePath: string; alias: string; guard: SnapshotImportGuard },
  task: (txn: SqlExecutor) => Promise<void>,
): Promise<void> {
  const { db, filePath, alias, guard } = artifact;
  let yielded: SnapshotYieldedError | null = null;
  let isDone = false;
  const stopWith = (): Error => (yielded = new SnapshotYieldedError());
  try {
    await db.withExclusiveTransactionAsync((connection) =>
      stopWithHold(
        connection,
        () => guard.holdLapsed?.() ?? false,
        async (txn) => {
          // Close the wrapper's empty deferred transaction, so ATTACH is legal.
          // Whatever happens next, hand it an empty one to close again: its
          // ROLLBACK would otherwise fail and could mask the real error, which
          // the caller dispatches on. The `.catch` covers one still open.
          await txn.execAsync('COMMIT');
          try {
            await txn.execAsync(`ATTACH DATABASE '${filePath.replace(/'/g, "''")}' AS ${alias}`);
            await task(txn);
            isDone = true;
            await txn.execAsync('BEGIN');
          } catch (error) {
            await txn.execAsync('BEGIN').catch(() => {});
            throw error;
          }
        },
        stopWith,
      ),
    );
  } catch (error) {
    if (!yielded) {
      throw error;
    }
    // The last transaction had committed when the hold ended: nothing is owed.
    if (!isDone) {
      throw yielded;
    }
  } finally {
    // On expo the connection's teardown already detached. This covers a database
    // that runs the task on the connection it has, such as the in-memory double.
    if (!yielded) {
      await db.execAsync(`DETACH DATABASE ${alias}`).catch(() => {});
    }
  }
}
