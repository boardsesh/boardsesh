import type { OfflineDatabase, SqlExecutor } from '../database';
import { WriteQueueTimeoutError } from './lock-errors';
import { beginImmediateWrite } from './pragmas';

type WritePriority = 'foreground' | 'background';

type WriteOptions = {
  /** Static operation label. Never put a scope, account or mutation ID here. */
  site: string;
  priority: WritePriority;
  /** Absolute wall-clock deadline shared across retries. */
  deadlineMs: number;
  /** Optional shorter budget for this attempt, including time spent queued. */
  timeoutMs?: number;
};

export type WriteContentionReport = {
  site: string;
  priority: WritePriority;
  waitMs: number;
  outcome: 'acquired' | 'expired';
  /** The writer running at arrival. More than one writer may run during a wait. */
  ownerSite: string;
  /** Time in the coordinator through release or expiry, including connection setup. */
  ownerHeldMs: number;
  /** One expired waiter per writer still holding its turn after 30 seconds. */
  firstSlowOwnerTimeout: boolean;
};

let reporter: ((report: WriteContentionReport) => void) | null = null;

export function setWriteContentionReporter(listener: (report: WriteContentionReport) => void): () => void {
  reporter = listener;
  return () => {
    if (reporter === listener) {
      reporter = null;
    }
  };
}

type Owner = { site: string; startedAt: number; releasedAt?: number; slowTimeoutReported?: boolean };
type WriteQueue = {
  owner: Owner | null;
  foreground: Array<() => void>;
  background: Array<() => void>;
  bypasses: number;
};

const queues = new WeakMap<OfflineDatabase, WriteQueue>();
// A waiting sync page gets a turn even under sustained interactive traffic.
const MAX_FOREGROUND_BYPASSES = 3;
const REPORT_WAIT_MS = 250;
const SLOW_OWNER_MS = 30_000;

function release(queue: WriteQueue): void {
  const waitingBackground = queue.background.length > 0;
  const foreground = queue.foreground.length > 0 && (!waitingBackground || queue.bypasses < MAX_FOREGROUND_BYPASSES);
  const lane = foreground ? queue.foreground : queue.background;
  queue.owner = null;
  // Reserve synchronously so another caller cannot jump ahead before the
  // next promise continuation runs.
  lane.shift()?.();
}

/**
 * Coordinate ONE write attempt on the published database handle. Never nest
 * on the same handle. Keep network requests, retry sleeps and unrelated work
 * outside this call. Recheck guards inside the lock.
 * Only the queue wait expires. Once a transaction starts, always await its
 * commit or rollback before handing off, even if the deadline passes.
 */
export async function runCoordinatedWrite<T>(
  db: OfflineDatabase,
  { site, priority, deadlineMs, timeoutMs }: WriteOptions,
  task: (remainingMs: number) => Promise<T>,
): Promise<T> {
  const arrivedAt = Date.now();
  const budgetMs = Math.min(deadlineMs - arrivedAt, timeoutMs ?? Infinity);
  if (budgetMs <= 0) {
    throw new WriteQueueTimeoutError();
  }

  let queue = queues.get(db);
  if (!queue) {
    queue = { owner: null, foreground: [], background: [], bypasses: 0 };
    queues.set(db, queue);
  }

  const initialOwner = queue.owner;
  const owner: Owner = { site, startedAt: arrivedAt };
  if (initialOwner) {
    const lane = queue[priority];
    const acquired = await new Promise<boolean>((resolve) => {
      const grant = () => {
        clearTimeout(timer);
        owner.startedAt = Date.now();
        queue.owner = owner;
        resolve(true);
      };
      const timer = setTimeout(() => {
        const position = lane.indexOf(grant);
        if (position < 0) {
          return;
        }
        lane.splice(position, 1);
        if (queue.background.length === 0) {
          queue.bypasses = 0;
        }
        resolve(false);
      }, budgetMs);
      lane.push(grant);
    });
    const now = Date.now();
    const waitMs = Math.max(0, now - arrivedAt);
    const expired = !acquired || waitMs >= budgetMs;
    if (reporter && (expired || waitMs >= REPORT_WAIT_MS)) {
      const ownerHeldMs = Math.max(0, (initialOwner.releasedAt ?? now) - initialOwner.startedAt);
      // A delayed handoff may expire after a long hold has already ended.
      // Only flag the same live writer, once across all waiters and retries.
      const firstSlowOwnerTimeout =
        expired && queue.owner === initialOwner && ownerHeldMs >= SLOW_OWNER_MS && !initialOwner.slowTimeoutReported;
      if (firstSlowOwnerTimeout) {
        initialOwner.slowTimeoutReported = true;
      }
      try {
        reporter({
          site,
          priority,
          waitMs,
          outcome: expired ? 'expired' : 'acquired',
          ownerSite: initialOwner.site,
          ownerHeldMs,
          firstSlowOwnerTimeout,
        });
      } catch {
        // A diagnostic failure must never fail a write or stall the handoff.
      }
    }
    if (!acquired) {
      throw new WriteQueueTimeoutError();
    }
  } else {
    queue.owner = owner;
  }

  try {
    // Also check after a handoff. Timers can be delayed while the app sleeps.
    const remainingMs = initialOwner ? budgetMs - Math.max(0, Date.now() - arrivedAt) : budgetMs;
    if (remainingMs <= 0) {
      throw new WriteQueueTimeoutError();
    }
    // Count only live admissions. An expired handoff must neither use up a
    // foreground bypass nor reset a turn already owed to the next live page.
    queue.bypasses = priority === 'foreground' && queue.background.length > 0 ? queue.bypasses + 1 : 0;
    return await task(remainingMs);
  } finally {
    owner.releasedAt = Date.now();
    release(queue);
  }
}

/**
 * Open one IMMEDIATE transaction. Both queueing and opening Expo's private
 * connection spend the attempt budget. Once started, await commit or rollback.
 * Check mutable guards under the lock in task, even if checked before opening.
 */
export function runCoordinatedImmediateWrite(
  db: OfflineDatabase,
  options: WriteOptions & {
    beforeOpen?: () => void;
    /** Cap opening the connection and acquiring the lock after queue admission. */
    acquisitionTimeoutMs?: number;
    /** Limit SQLite's lock wait independently of the time spent in the queue. */
    busyTimeoutMs?: number;
  },
  task: (transaction: SqlExecutor) => Promise<void>,
): Promise<void> {
  const attemptDeadline = Math.min(options.deadlineMs, Date.now() + (options.timeoutMs ?? Infinity));
  return runCoordinatedWrite(db, { ...options, deadlineMs: attemptDeadline }, (remainingMs) => {
    const acquisitionDeadline = Math.min(attemptDeadline, Date.now() + (options.acquisitionTimeoutMs ?? Infinity));
    options.beforeOpen?.();
    return db.withExclusiveTransactionAsync(async (transaction) => {
      const busyMs = Math.min(remainingMs, acquisitionDeadline - Date.now(), options.busyTimeoutMs ?? Infinity);
      if (busyMs <= 0) {
        throw new WriteQueueTimeoutError();
      }
      // A separately capped writer can spend most of its budget in line.
      // Recheck its remaining time through the last call before BEGIN.
      const lockDeadline =
        options.busyTimeoutMs !== undefined || options.acquisitionTimeoutMs !== undefined
          ? acquisitionDeadline
          : undefined;
      await beginImmediateWrite(transaction, busyMs, lockDeadline);
      await task(transaction);
    });
  });
}
