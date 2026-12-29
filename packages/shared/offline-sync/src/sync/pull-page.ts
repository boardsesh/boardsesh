// Writes one fetched page and its cursor in one transaction.

import type { OfflineDatabase, SqlExecutor } from '../database';
import { HoldEndedError, stopWithHold } from '../db/stop-with-hold';
import { hasLostHold } from '../mutation-queue/background-guard';
import { writePullDocuments } from './document-writer';
import type { SchemaDriftReporter } from './pull-client';
import { runPullWrite } from './pull-write';

export async function upsertDocuments(
  db: OfflineDatabase,
  tableName: string,
  documents: Record<string, unknown>[],
  allowedColumns: readonly string[],
  /**
   * Fields the resolver emits on purpose and this table does not store — see
   * `TableSyncConfig.transientColumns`. Skipped like any other unknown column,
   * but WITHOUT a drift report: they are the contract, not a drift from it.
   */
  transientColumns: readonly string[],
  onSchemaDrift?: SchemaDriftReporter,
  page?: {
    canWrite: () => boolean;
    /** The board the page is for. Absent for a user table. */
    scopeKey?: string;
    afterUpsert: (transaction: SqlExecutor) => Promise<void>;
    preserveNewerRows: boolean;
  },
): Promise<boolean> {
  if (documents.length === 0) {
    return true;
  }

  // One exclusive transaction per page (≤ PAGE_LIMIT rows): a big board pull is
  // thousands of pages, and a per-50-row transaction multiplied every page's
  // commit overhead by 10 while giving the drainer no meaningful extra window —
  // it can interleave between pages either way.
  let committed = false;
  // The COMMIT is the wrapper's and so outside the guard, on purpose. It follows
  // the guard's last check directly, and it is one short write: the page and its
  // cursor are both in, or neither is.
  try {
    await runPullWrite(
      db,
      (connection) =>
        stopWithHold(
          connection,
          () => hasLostHold(page?.scopeKey),
          async (transaction) => {
            // A retried attempt re-runs this whole body, and the rollback of the failed one
            // means none of its rows are there — so reset rather than carry the last
            // attempt's verdict into this one.
            committed = false;
            if (page && !page.canWrite()) {
              return;
            }
            await writePullDocuments(
              transaction,
              tableName,
              documents,
              allowedColumns,
              transientColumns,
              page?.preserveNewerRows ?? false,
              onSchemaDrift,
            );
            await page?.afterUpsert(transaction);
            committed = true;
          },
        ),
      { site: 'pull-page' },
    );
  } catch (error) {
    // The page rolled back and its cursor stayed, like a page a guard refused.
    if (error instanceof HoldEndedError) {
      return false;
    }
    throw error;
  }
  return committed;
}
