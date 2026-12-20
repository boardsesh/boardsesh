import { AsyncLocalStorage } from 'node:async_hooks';
import { ClimbSearchBusyError, getClimbSearchAdmission } from '@boardsesh/db/client';
import type { Database } from './client';
import { logger } from '../utils/logger';

const searchScope = new AsyncLocalStorage<{ signal?: AbortSignal }>();
let waiting = 0;
let acquired = 0;

/** Only DB-backed climb search pages and counts enter this scope. */
export function runSearchRead<Result>(work: () => Promise<Result>, signal?: AbortSignal) {
  // Admit the whole read, including the popular-sort readiness SELECT.
  // Each page's fallback transactions run sequentially on the same slot.
  return getClimbSearchAdmission().run(() => searchScope.run({ signal }, work), signal);
}

/** Counts from this process. A transaction owns a connection once BEGIN returns. */
export function searchPressure() {
  const { queued, limit, sharedPool } = getClimbSearchAdmission();
  return { queued, limit, waiting, acquired, sharedPool };
}

export function logSearchFailure(operation: 'searchClimbs' | 'countClimbs', error: unknown) {
  if (error instanceof ClimbSearchBusyError) {
    if (error.reason !== 'cancelled') {
      logger.warn('[climbSearch] admission refused', { operation, reason: error.reason, ...searchPressure() });
    }
    return;
  }
  logger.error(`Error in ${operation}:`, error);
}

export function searchTransaction(client: Database): Database['transaction'] {
  const scope = searchScope.getStore();
  if (!scope) {
    return client.transaction.bind(client);
  }

  return async (work, config) => {
    if (scope.signal?.aborted) {
      throw new ClimbSearchBusyError('cancelled');
    }
    waiting++;
    let started = false;
    try {
      return await client.transaction((transaction) => {
        started = true;
        waiting--;
        acquired++;
        // A disconnect during BEGIN cannot cancel postgres.js's own queue.
        if (scope.signal?.aborted) {
          throw new ClimbSearchBusyError('cancelled');
        }
        return work(transaction);
      }, config);
    } finally {
      if (started) {
        acquired--;
      } else {
        waiting--;
      }
    }
  };
}
