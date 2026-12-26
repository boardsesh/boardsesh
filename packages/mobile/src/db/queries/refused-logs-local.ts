import type { SqlExecutor } from '@boardsesh/offline-sync';

/**
 * The logs of a climb that the server refused, or that ran out of tries. They stay on this phone and under Sync
 * issues in Settings, and the server has none of them.
 */
export async function readRefusedLogsLocal(db: SqlExecutor, climbUuid: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ uuid: string }>(
    `SELECT idempotency_key AS uuid FROM pending_mutations
     WHERE table_name = 'boardsesh_ticks' AND operation = 'create' AND status = 'dead_letter'
       AND json_extract(payload, '$.climbUuid') = ?`,
    [climbUuid],
  );
  return rows.map(({ uuid }) => uuid);
}
