import { createPool, createReadPool, type PoolInstance } from './postgres';

// A list and its count can arrive together. Leave at least half of a shared
// pool available to board, session and other reads, even during a crawl.
const MAX_WAIT_MS = 2_000;
const QUEUED_BATCHES = 4;

export class ClimbSearchBusyError extends Error {
  constructor(readonly reason: 'full' | 'timeout' | 'cancelled') {
    super('Climb search is temporarily unavailable');
    this.name = 'ClimbSearchBusyError';
  }
}

/** Queue *before* postgres.js. Its own transaction queue cannot be cancelled. */
export class ClimbSearchAdmission {
  private active = 0;
  private readonly queue = new Set<() => void>();
  readonly limit: number | undefined;

  constructor(
    readonly sharedPool: boolean,
    poolSize: number,
  ) {
    this.limit = sharedPool && poolSize > 1 ? Math.floor(poolSize / 2) : undefined;
  }

  get queued() {
    return this.queue.size;
  }

  async run<Result>(work: () => Promise<Result>, signal?: AbortSignal): Promise<Result> {
    if (signal?.aborted) {
      throw new ClimbSearchBusyError('cancelled');
    }
    if (this.limit === undefined) {
      return work();
    }

    const deadline = performance.now() + MAX_WAIT_MS;
    if (this.active < this.limit) {
      this.active++;
    } else {
      if (this.queued >= this.limit * QUEUED_BATCHES) {
        throw new ClimbSearchBusyError('full');
      }
      await this.wait(signal);
    }

    try {
      // The previous holder may settle before an overdue timer or just as
      // the caller disconnects. Recheck in the waiting caller's own context.
      if (signal?.aborted) {
        throw new ClimbSearchBusyError('cancelled');
      }
      if (performance.now() >= deadline) {
        throw new ClimbSearchBusyError('timeout');
      }
      return await work();
    } finally {
      // Transfer ownership directly. A newcomer cannot jump the queue, and
      // cancellation never frees a running query's slot before it settles.
      const next = this.queue.values().next().value;
      if (next) {
        next();
      } else {
        this.active--;
      }
    }
  }

  private wait(signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      const finish = (reason?: 'timeout' | 'cancelled') => {
        if (!this.queue.delete(grant)) {
          return;
        }
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        if (reason) {
          reject(new ClimbSearchBusyError(reason));
        } else {
          resolve();
        }
      };
      const grant = () => finish();
      const cancel = () => finish('cancelled');
      const timer = setTimeout(() => finish('timeout'), MAX_WAIT_MS);
      this.queue.add(grant);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }
}

// Next.js can load multiple copies of this module against one cached pool.
// Key by the actual client so replacing the pool also replaces its limit.
const globalCache = globalThis as typeof globalThis & {
  __boardseshSearchAdmissions?: WeakMap<PoolInstance, ClimbSearchAdmission>;
};
const admissions = (globalCache.__boardseshSearchAdmissions ??= new WeakMap<PoolInstance, ClimbSearchAdmission>());

export function getClimbSearchAdmission(): ClimbSearchAdmission {
  const pool = createReadPool();
  let admission = admissions.get(pool);
  if (!admission) {
    admission = new ClimbSearchAdmission(pool === createPool(), pool.options.max);
    admissions.set(pool, admission);
  }
  return admission;
}
