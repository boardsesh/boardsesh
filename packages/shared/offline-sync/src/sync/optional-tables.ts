// User tables a server may not have yet (`TableSyncConfig.optionalOnServer`).
//
// GraphQL refuses a whole document over one unknown field, and one failed table
// ends the pull. So an app that reaches phones before the server knows its new
// table would stop pulling everything after it. Such a table is skipped instead,
// with its checkpoint left where it was, and a marker in `sync_meta` says whether
// the phone's copy can be trusted: `read` once a pull reached the end, `off` when
// the server does not serve it, absent before the first full pull. Phones already
// hold `user_data_complete` from before the table existed, so that marker cannot
// answer for it.

import type { OfflineDatabase, SqlExecutor } from '../database';
import { getCheckpointKey } from './checkpoints';
import { runGuardedPullWrite } from './pull-write';
import { TABLE_CONFIGS, type TableSyncConfig } from './table-config';

/** What an older server says about this table's query, or its `enabledField`. */
export function missingTablePattern({ queryName, optionalOnServer }: TableSyncConfig): RegExp {
  const fields = [queryName, optionalOnServer?.enabledField].filter(Boolean).join('|');
  return new RegExp(`Cannot query field "(?:${fields})"`);
}

/** Whether an answered page says the copy may be read; undefined when it says nothing. */
export function readServedFlag(
  { optionalOnServer }: TableSyncConfig,
  response: Record<string, unknown>,
): boolean | undefined {
  if (!optionalOnServer?.enabledField) {
    return true;
  }
  const enabled = response[optionalOnServer.enabledField];
  return typeof enabled === 'boolean' ? enabled : undefined;
}

/** Stamp what the pull learned. True when that changed, so the table's readers must look again. */
export async function markTableCoverage(
  db: OfflineDatabase,
  tableName: string,
  served: boolean,
  canWrite: () => boolean,
): Promise<boolean> {
  const coverage = TABLE_CONFIGS[tableName]?.optionalOnServer?.coverage;
  if (!coverage) {
    return false;
  }
  const key = getCheckpointKey(coverage);
  const mode = served ? 'read' : 'off';
  const current = await db.getFirstAsync<{ mode: string | null }>('SELECT value AS mode FROM sync_meta WHERE key = ?', [
    key,
  ]);
  if (current?.mode === mode) {
    return false;
  }
  return runGuardedPullWrite(db, { site: 'table-coverage', canWrite }, async (transaction) => {
    await transaction.runAsync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [key, mode]);
  });
}

/** True when the phone holds the whole table and the server still serves it. */
export async function isTableCovered(db: SqlExecutor, tableName: string): Promise<boolean> {
  const coverage = TABLE_CONFIGS[tableName]?.optionalOnServer?.coverage;
  if (!coverage) {
    return false;
  }
  const row = await db.getFirstAsync<{ mode: string | null }>('SELECT value AS mode FROM sync_meta WHERE key = ?', [
    getCheckpointKey(coverage),
  ]);
  return row?.mode === 'read';
}
