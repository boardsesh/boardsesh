import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { SqlExecutor } from '@boardsesh/offline-sync';
import { SPRAY_GRADE_REQUIRED } from '@boardsesh/offline-sync/error-classification';

type LocalSend = Pick<
  AscentFeedItem,
  | 'uuid'
  | 'climbUuid'
  | 'climbName'
  | 'layoutId'
  | 'angle'
  | 'status'
  | 'attemptCount'
  | 'quality'
  | 'difficulty'
  | 'climbedAt'
  | 'comment'
> & { isMirror: number; isBenchmark: number };

// The normal feed cannot include a rejected create. Read only this owner's
// oldest unresolved first send, even if the wall isn't downloaded anymore.
export async function readRejectedSpraySend(
  db: SqlExecutor,
  owner: string,
): Promise<(AscentFeedItem & { gradeRequired: true }) | null> {
  const tick = await db.getFirstAsync<LocalSend>(
    `SELECT t.uuid, t.climb_uuid AS climbUuid, coalesce(c.name, '') AS climbName, c.layout_id AS layoutId,
         t.angle, t.status, t.is_mirror AS isMirror, t.is_benchmark AS isBenchmark,
         coalesce(t.attempt_count,1) AS attemptCount, t.quality, t.difficulty,
         t.climbed_at AS climbedAt, coalesce(t.comment,'') AS comment
       FROM pending_mutations m
       JOIN sync_meta owner ON owner.key='local_user_id' AND owner.value=?
       JOIN boardsesh_ticks t ON t.uuid=COALESCE(m.entity_key,m.idempotency_key)
          AND (t.user_id IS NULL OR t.user_id=owner.value)
       LEFT JOIN board_climbs c ON c.board_type=t.board_type AND c.uuid=t.climb_uuid
       WHERE m.table_name='boardsesh_ticks' AND m.status='dead_letter' AND m.last_error=?
         AND t.board_type='spray' AND t.status IN ('send','flash')
       ORDER BY m.id LIMIT 1`,
    [owner, SPRAY_GRADE_REQUIRED],
  );
  if (!tick) {
    return null;
  }
  return {
    ...tick,
    gradeRequired: true,
    boardType: 'spray',
    isMirror: !!tick.isMirror,
    isBenchmark: !!tick.isBenchmark,
    difficultyName: null,
    consensusDifficulty: null,
    consensusDifficultyName: null,
    setterUsername: null,
    boardId: null,
    boardDisplayName: null,
    boardseshDifficulty: null,
    boardseshConfidence: null,
    qualityAverage: null,
    isNoMatch: false,
    frames: null,
  };
}
