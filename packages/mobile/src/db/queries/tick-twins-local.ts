import type { SqlExecutor } from '@boardsesh/offline-sync';

// syncTicks omits provider IDs. Use exactly the local logbook's ascent key,
// including nullable payload fields, for both reads and optimistic edits.
// A holds revision or session may only be present on one copy.
const ascentKey = [
  'board_type',
  'climb_uuid',
  'angle',
  'climbed_at',
  'is_mirror',
  'status',
  'attempt_count',
  'quality',
  'difficulty',
  'is_benchmark',
  'comment',
];

// Same key after a send is changed to an attempt, so the next edit still
// sees a single logical tick. A different timestamp, status or payload splits it.
export const TICK_GROUP_SQL = ascentKey.map((column) => `t.${column}`).join(', ');

const sameAscent = ascentKey.map((column) => `t.${column} IS target.${column}`).join(' AND ');

export async function readTickTwinUuids(db: SqlExecutor, owner: string, uuid: string): Promise<string[]> {
  const twins = await db.getAllAsync<{ uuid: string }>(
    `SELECT t.uuid FROM boardsesh_ticks target
     JOIN boardsesh_ticks t ON ${sameAscent}
     WHERE target.uuid = ? AND target.status IN ('send', 'flash', 'attempt') AND target.climbed_at IS NOT NULL
       AND t.uuid <> target.uuid AND (target.user_id = ? OR target.user_id IS NULL)
       AND (t.user_id = ? OR t.user_id IS NULL)`,
    [uuid, owner, owner],
  );
  return twins.map((twin) => twin.uuid);
}
