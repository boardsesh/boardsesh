import type { OfflineDatabase } from '../database';
import { applyBusyTimeout } from './pragmas';

type LateColumns = {
  tableName: 'boardsesh_ticks' | 'user_favorites';
  columns: readonly { name: string; type: 'TEXT' | 'INTEGER' }[];
};

const LATE_COLUMNS: readonly LateColumns[] = [
  { tableName: 'boardsesh_ticks', columns: [{ name: 'mutation_group_uuid', type: 'TEXT' }] },
  {
    tableName: 'user_favorites',
    columns: [
      // The climb the server shows for this one, when it is a duplicate.
      { name: 'canonical_climb_uuid', type: 'TEXT' },
      // 1 on a row this phone wrote and has not pulled since (sync/favorite-rows.ts).
      { name: 'is_own_write', type: 'INTEGER' },
    ],
  },
];

/**
 * Columns added to a synced table without raising the schema version: raising it
 * would lock the previous stable bundle out of its logbook and outbox after an
 * OTA rollback, and that bundle can use the table with a column it does not know.
 * The table is pulled again once, to fill the column on the rows already here.
 */
export async function addLateColumns(db: OfflineDatabase): Promise<void> {
  for (const { tableName, columns } of LATE_COLUMNS) {
    const lastColumn = `SELECT 1 FROM pragma_table_info('${tableName}') WHERE name = '${columns[columns.length - 1].name}'`;
    if (await db.getFirstAsync(lastColumn)) {
      continue;
    }
    await db.withExclusiveTransactionAsync(async (txn) => {
      await applyBusyTimeout(txn);
      if (await txn.getFirstAsync(lastColumn)) {
        return;
      }
      for (const { name, type } of columns) {
        await txn.execAsync(`ALTER TABLE ${tableName} ADD COLUMN ${name} ${type}`);
      }
      await txn.runAsync(`DELETE FROM sync_meta WHERE key = 'checkpoint:${tableName}'`);
    });
  }
}
