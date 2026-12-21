import { SPRAY_GRADE_REQUIRED } from '@boardsesh/offline-sync/error-classification';

// Count even a send with no grade, but preserve the earliest graded send
// for the legacy grade fallback. Scope both decisions to this owner and angle.
export function localSprayGradeJoin(
  boardName: string,
  angle: number,
  viewerId: string | null,
): {
  sql: string;
  binds: (string | number | null)[];
} {
  if (boardName !== 'spray') {
    return { sql: '', binds: [] };
  }
  return {
    sql: `LEFT JOIN local_climb_opinions local_vote ON local_vote.climb_uuid = c.uuid
      AND local_vote.board_type = 'spray' AND local_vote.angle = ? AND local_vote.user_id = ?
    LEFT JOIN boardsesh_ticks local_first_ascent ON local_first_ascent.uuid = (
      SELECT first_tick.uuid FROM boardsesh_ticks first_tick
      WHERE first_tick.climb_uuid = c.uuid AND first_tick.board_type = 'spray'
        AND first_tick.angle = ? AND first_tick.user_id = ?
        AND first_tick.status IN ('send', 'flash')
        AND NOT EXISTS (
          SELECT 1 FROM pending_mutations rejected
          WHERE rejected.table_name = 'boardsesh_ticks' AND rejected.status = 'dead_letter'
            AND rejected.last_error IS NOT 'BLOCKED_TICK_EDIT'
            -- An unrelated rejected edit cannot undo a confirmed send. For
            -- older payloads the first-send grade error is explicit evidence.
            AND (rejected.operation = 'create' OR rejected.last_error = '${SPRAY_GRADE_REQUIRED}'
              OR (rejected.operation = 'update' AND CASE WHEN json_valid(rejected.payload) THEN
                json_extract(rejected.payload, '$.previousStatus') = 'attempt' OR
                json_extract(rejected.payload, '$.previousAngle') <> first_tick.angle END))
            AND (rejected.idempotency_key = first_tick.uuid OR rejected.entity_key = first_tick.uuid OR
              first_tick.uuid IN (SELECT value FROM json_each(
                CASE WHEN json_valid(rejected.payload) THEN rejected.payload END, '$.twinUuids')))
        )
      ORDER BY first_tick.difficulty IS NULL, first_tick.climbed_at ASC, first_tick.uuid ASC LIMIT 1
    )`,
    binds: [angle, viewerId, angle, viewerId],
  };
}
