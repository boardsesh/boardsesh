import type { SqlExecutor } from '@boardsesh/offline-sync';

// Older pulls lack a group id. Keep the previous display grouping there,
// but never infer permission to edit another row from a matching payload.
const identity = ['board_type', 'climb_uuid', 'angle', 'climbed_at', 'status'];
const legacyFields = ['is_mirror', 'attempt_count', 'quality', 'difficulty', 'is_benchmark', 'comment'];

// Another member may have changed since a partial pull. A matching group
// never joins two different climbs, angles, climb times or results.
export const TICK_GROUP_SQL = [
  't.mutation_group_uuid',
  ...identity.map((column) => `t.${column}`),
  ...legacyFields.map((column) => `CASE WHEN t.mutation_group_uuid IS NULL THEN t.${column} END`),
].join(', ');

export const VISIBLE_TICK_SQL = 'COALESCE(MAX(CASE WHEN t.uuid = t.mutation_group_uuid THEN t.uuid END), MIN(t.uuid))';
const sameTick = identity.map((column) => `t.${column} IS target.${column}`).join(' AND ');

/** A queued write owns every copy of this logical tick until reconciliation. */
export function readPendingTickWrite(db: SqlExecutor, uuid: string) {
  return db.getFirstAsync<{
    idempotency_key: string;
    entity_key: string | null;
    status: string;
    last_error: string | null;
  }>(
    `SELECT idempotency_key, entity_key, status, last_error FROM pending_mutations WHERE table_name = 'boardsesh_ticks'
      AND (idempotency_key = ? OR entity_key = ? OR
        ? IN (SELECT value FROM json_each(CASE WHEN json_valid(payload) THEN payload END, '$.twinUuids')))
      ORDER BY id DESC LIMIT 1`,
    [uuid, uuid, uuid],
  );
}

export async function readTickTwinUuids(db: SqlExecutor, owner: string, uuid: string): Promise<string[]> {
  const twins = await db.getAllAsync<{ uuid: string }>(
    `SELECT t.uuid FROM boardsesh_ticks target
     JOIN boardsesh_ticks t ON t.mutation_group_uuid = target.mutation_group_uuid AND ${sameTick}
     WHERE target.uuid = ? AND target.uuid = target.mutation_group_uuid AND target.status IN ('send', 'flash', 'attempt') AND target.climbed_at IS NOT NULL
       AND t.uuid <> target.uuid AND (target.user_id = ? OR target.user_id IS NULL)
       AND (t.user_id = ? OR t.user_id IS NULL)`,
    [uuid, owner, owner],
  );
  return twins.map((twin) => twin.uuid);
}
