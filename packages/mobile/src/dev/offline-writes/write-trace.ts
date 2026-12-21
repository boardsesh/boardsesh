import type { SqlExecutor } from '@boardsesh/offline-sync';
import type { QaDatabase } from './request';

export type WriteTrace = { site: string; stage: string; elapsedMs: number };

/** Track only statements that acquire/release a writer, never the enclosing ATTACH lifetime. */
export function tracedDatabase(
  database: QaDatabase,
  trace: WriteTrace[],
  startedAt: number,
  onSnapshotAcquired: () => void,
): QaDatabase {
  // The import opens one private connection before the first foreground
  // write. Those writes run through the same handle, with their own transactions.
  let snapshotStarted = false;
  const record = (site: string, stage: string) => {
    // Keep the initial reconciliation evidence as well as the latest cleanup.
    if (trace.length >= 500) {
      trace.splice(100, 1);
    }
    trace.push({ site, stage, elapsedMs: Date.now() - startedAt });
  };
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === 'withExclusiveTransactionAsync') {
        return async (task: (transaction: SqlExecutor) => Promise<void>) => {
          const site = snapshotStarted ? 'foreground' : 'snapshot';
          snapshotStarted = true;
          record(site, 'transaction-start');
          try {
            await target.withExclusiveTransactionAsync((transaction) =>
              task(
                new Proxy(transaction, {
                  get(executor, member, executorReceiver) {
                    if (member === 'execAsync') {
                      return async (statement: string) => {
                        const acquiring = /(?:^|;\s*)BEGIN (?:IMMEDIATE|EXCLUSIVE)$/i.test(statement.trim());
                        const releasing = /^(?:COMMIT|ROLLBACK)$/i.test(statement.trim());
                        if (acquiring) {
                          record(site, 'waiting');
                        }
                        if (releasing) {
                          record(site, 'cleanup-start');
                        }
                        await executor.execAsync(statement);
                        if (acquiring) {
                          record(site, 'acquired');
                          if (site === 'snapshot') {
                            onSnapshotAcquired();
                          }
                        }
                        if (releasing) {
                          record(site, 'released');
                        }
                      };
                    }
                    const method: unknown = Reflect.get(executor, member, executorReceiver);
                    return typeof method === 'function' ? method.bind(executor) : method;
                  },
                }),
              ),
            );
          } finally {
            record(site, 'transaction-settled');
          }
        };
      }
      const method: unknown = Reflect.get(target, property, receiver);
      return typeof method === 'function' ? method.bind(target) : method;
    },
  });
}
