import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from './client';

const searchScope = new AsyncLocalStorage<boolean>();
let waiting = 0;
let acquired = 0;

/** Only DB-backed climb search pages and counts enter this scope. */
export function runSearchRead<Result>(work: () => Promise<Result>) {
  return searchScope.run(true, work);
}

/** Counts from this process. A transaction owns a connection once BEGIN returns. */
export function searchPressure() {
  return { waiting, acquired, sharedPool: !process.env.READ_REPLICA_URL };
}

export function searchTransaction(client: Database): Database['transaction'] {
  if (!searchScope.getStore()) {
    return client.transaction.bind(client);
  }
  return async (work, config) => {
    waiting++;
    let started = false;
    try {
      return await client.transaction((transaction) => {
        started = true;
        waiting--;
        acquired++;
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
