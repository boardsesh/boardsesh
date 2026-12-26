import type { SqlExecutor } from '../database';

/**
 * Whether writes to these tables wait here that a drain can still send. Not one that
 * was refused for good, nor one that depends on such a write, at any distance: that
 * one is `pending` too, but `peekPending` never hands it out while the other is there.
 */
export async function hasSendableWrites(db: SqlExecutor, tableNames: readonly string[]): Promise<boolean> {
  const sendable = await db.getFirstAsync<{ found: number }>(
    `WITH RECURSIVE stuck(idempotency_key) AS (
       SELECT idempotency_key FROM pending_mutations WHERE status = 'dead_letter'
       UNION
       SELECT dependent.idempotency_key FROM pending_mutations dependent
         JOIN stuck ON dependent.depends_on_key = stuck.idempotency_key
     )
     SELECT 1 AS found FROM pending_mutations
     WHERE status = 'pending' AND table_name IN (SELECT value FROM json_each(?))
       AND idempotency_key NOT IN (SELECT idempotency_key FROM stuck)
     LIMIT 1`,
    [JSON.stringify(tableNames)],
  );
  return sendable != null;
}
