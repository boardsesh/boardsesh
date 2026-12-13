import type { OfflineDatabase } from '../../database';
import { writeBootstrapRetryRows, type BootstrapRetryState } from '../bootstrap-retry';
import { runPullWrite } from '../pull-write';

/** A retry state committed the way the engine commits one (#5851): rows in their own write transaction. */
export function writeRetryState(
  database: OfflineDatabase,
  scopeKey: string,
  retryState: BootstrapRetryState,
): Promise<BootstrapRetryState> {
  return runPullWrite(database, (transaction) => writeBootstrapRetryRows(transaction, scopeKey, retryState), {
    site: 'test-seed',
  });
}
