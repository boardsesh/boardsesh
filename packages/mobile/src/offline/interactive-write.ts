import { runDiagnosticOperation } from '../lib/mobile-diagnostics';
import {
  runCoordinatedImmediateWrite,
  runLocalWriteWithRetry,
  OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS,
  OFFLINE_DB_RETRY_BUSY_TIMEOUT_MS,
  OFFLINE_DB_FALLBACK_BUSY_TIMEOUT_MS,
  WriteQueueTimeoutError,
  type OfflineDatabase,
  type SqlExecutor,
} from '@boardsesh/offline-sync';
import { localWriteRetryOptions, reportLocalWriteFailure } from './local-write-telemetry';
import { captureLocalWriteWindow, type LocalWriteWindow } from './local-write-window';
import { takeInjectedWriteFault } from './dev/write-fault-injection';

/**
 * Run one local write through the shared retry ladder (issue #4315).
 *
 * Every write in this file is a single `withExclusiveTransactionAsync` task, so
 * losing the single-writer lock rolls back both the data row and the outbox row
 * it would have queued — the whole write vanishes and, for a tick, the send is
 * gone.
 *
 * The task opens IMMEDIATE rather than just arming `busy_timeout` (#4332). These
 * tasks read before they write — `getLocalUserId` for the owner stamp — and a
 * deferred transaction that reads first never reaches SQLite's busy handler when
 * it upgrades to a write, so the timeout was set and then ignored and a contended
 * tick died in about a millisecond. `beginImmediateWrite` takes the write lock up
 * front, which is the only way the wait below is real. Keep using it even in a
 * task that happens to write first today: the next person to add a read above the
 * INSERT would silently bring the bug back.
 *
 * Every statement inside `task` MUST be safe to re-run: a `SQLITE_BUSY` can
 * surface at COMMIT, so a retry can follow an attempt that actually landed.
 */
export function runLocalWrite(
  db: OfflineDatabase,
  tableName: string,
  operation: 'create' | 'update' | 'delete',
  task: (txn: SqlExecutor) => Promise<void>,
  {
    writeWindow = captureLocalWriteWindow(),
    outboxOnly = false,
  }: {
    writeWindow?: LocalWriteWindow;
    outboxOnly?: boolean;
  } = {},
): Promise<void> {
  const { deadlineMs, assertCurrent } = writeWindow;
  return runDiagnosticOperation(
    'data',
    outboxOnly ? 'sqlite.outbox_fallback' : 'sqlite.write',
    (diagnostic) =>
      runLocalWriteWithRetry(
        async (attempt) => {
          diagnostic.step('transaction', { attempt });
          assertCurrent();
          if (__DEV__ && !outboxOnly) {
            const injectedFault = takeInjectedWriteFault('before-task');
            if (injectedFault) {
              throw injectedFault;
            }
          }
          const foregroundTimeout =
            attempt === 1 ? OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS : OFFLINE_DB_RETRY_BUSY_TIMEOUT_MS;
          const timeoutMs = outboxOnly ? OFFLINE_DB_FALLBACK_BUSY_TIMEOUT_MS : foregroundTimeout;
          // A sync page can take longer than a tick's SQLite busy timeout.
          // Keep the tick in line until its tap deadline. Only a real attempt
          // should give up its position and sleep before retrying.
          const limits = tableName === 'boardsesh_ticks' ? { busyTimeoutMs: timeoutMs } : { timeoutMs };
          const site = outboxOnly ? 'tick-outbox-only' : tableName;
          await runCoordinatedImmediateWrite(
            db,
            { site, priority: 'foreground', deadlineMs, ...limits, beforeOpen: assertCurrent },
            async (txn) => {
              assertCurrent();
              await task(txn);
              assertCurrent();
            },
          );
          if (__DEV__ && !outboxOnly) {
            const injectedFault = takeInjectedWriteFault('after-commit');
            if (injectedFault) {
              throw injectedFault;
            }
          }
        },
        {
          ...localWriteRetryOptions(tableName, operation, outboxOnly),
          budgetMs: Math.max(0, deadlineMs - Date.now()),
        },
      ),
    { table: tableName, kind: operation },
  );
}

// The database writer releases between attempts. Keep a toggle's place for
// the entire retry ladder so a newer opposite tap cannot commit ahead of it.
// Other items and ticks can still use the database during retry sleeps.
const toggleWaiters = new WeakMap<OfflineDatabase, Map<string, Array<() => void>>>();

type OrderedToggleTable =
  | 'user_favorites'
  | 'user_climb_later'
  | 'user_follows'
  | 'setter_follows'
  | 'user_playlist_pins';

/**
 * Taps with the same key run in the order they were made. Two kinds of tap reach
 * past the row they name, and only find out how far inside the transaction:
 * unfollowing a setter also removes a linked user, and taking a climb off Climb
 * later also takes off its duplicates. Each of those kinds shares one key, so a
 * retry cannot undo a later tap on another row.
 */
function toggleOrderKey(table: OrderedToggleTable, identifier: string): string {
  switch (table) {
    case 'setter_follows':
    case 'user_follows':
      return 'authors';
    case 'user_climb_later':
      return table;
    default:
      return `${table}:${identifier}`;
  }
}

export async function runOrderedToggle(
  db: OfflineDatabase,
  table: OrderedToggleTable,
  identifier: string,
  operation: 'create' | 'delete',
  task: (txn: SqlExecutor) => Promise<void>,
): Promise<void> {
  const tappedAt = Date.now();
  const writeWindow = captureLocalWriteWindow();
  // Both expiry paths happen before the retry ladder can report a failure.
  const reportExpiry = () => {
    const error = new WriteQueueTimeoutError();
    reportLocalWriteFailure(table, operation, { error, elapsedMs: Date.now() - tappedAt });
    return error;
  };
  // Each tap's nine-second budget starts at the tap. Where taps share a key,
  // waiting behind earlier ones can exhaust it before an unrelated tap gets an attempt.
  const key = toggleOrderKey(table, identifier);
  let active = toggleWaiters.get(db);
  if (!active) {
    active = new Map();
    toggleWaiters.set(db, active);
  }
  const waiting = active.get(key);
  const queue = waiting ?? [];
  if (!waiting) {
    active.set(key, queue);
  } else {
    const admitted = await new Promise<boolean>((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(
        () => {
          const index = queue.indexOf(grant);
          if (index < 0) {
            return;
          }
          queue.splice(index, 1);
          resolve(false);
        },
        Math.max(0, writeWindow.deadlineMs - Date.now()),
      );
      queue.push(grant);
    });
    if (!admitted) {
      throw reportExpiry();
    }
  }
  try {
    // Timers may be late after resuming the app.
    if (Date.now() >= writeWindow.deadlineMs) {
      throw reportExpiry();
    }
    await runLocalWrite(db, table, operation, task, { writeWindow });
  } finally {
    const next = queue.shift();
    if (next) {
      next();
    } else {
      active.delete(key);
    }
  }
}
