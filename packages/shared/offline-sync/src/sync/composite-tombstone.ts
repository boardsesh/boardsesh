import type { SqlExecutor, SqlValue } from '../database';
import { dropFavoriteRemovedElsewhere, FAVORITE_HAS_QUEUED_ADD } from './favorite-rows';

type CompositeKey = {
  /** The row's key, in the order of the table's `primaryKeyColumns`. */
  keyParts: readonly string[];
  keyColumns: readonly string[];
  /** The resurrection guard: a row newer than the tombstone stays. */
  guardClause: string;
  guardParams: readonly SqlValue[];
};

/** Delete the row a tombstone names in a table with a composite key. Returns how many rows went. */
export async function applyCompositeTombstone(
  transaction: SqlExecutor,
  { tableName, deletedAt }: { tableName: string; deletedAt: string },
  { keyParts, keyColumns, guardClause, guardParams }: CompositeKey,
): Promise<number> {
  const isFavorite = tableName === 'user_favorites';
  const keyClause = keyColumns.map((column) => `${column} = ?`).join(' AND ');
  // A favourite whose save still waits stays, also on a phone whose clock is behind.
  const queuedClause = isFavorite ? ` AND NOT ${FAVORITE_HAS_QUEUED_ADD}` : '';
  const deleteResult = await transaction.runAsync(
    `DELETE FROM ${tableName} WHERE ${keyClause}${guardClause}${queuedClause}`,
    [...keyParts, ...guardParams],
  );
  const deletedRows = deleteResult?.changes ?? 0;
  if (!isFavorite) {
    return deletedRows;
  }
  const [boardName, climbUuid] = ['board_name', 'climb_uuid'].map((column) => keyParts[keyColumns.indexOf(column)]);
  return deletedRows + (await dropFavoriteRemovedElsewhere(transaction, { boardName, climbUuid, deletedAt }));
}
