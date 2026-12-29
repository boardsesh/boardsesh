import { canServeLocalUserData, getLocalUserId, type SqlExecutor } from '@boardsesh/offline-sync';
import type { TickStatus } from '@boardsesh/shared-schema';
import { TICK_GROUP_SQL, VISIBLE_TICK_SQL } from './tick-twins-local';

export type VideoTick = {
  uuid: string;
  boardType: string;
  /** Supplied by the owner's ascent feed when available. The offline tick table only has the family. */
  boardId?: number | null;
  climbUuid: string;
  climbName: string | null;
  layoutId: number | null;
  angle: number;
  isMirror: boolean;
  climbedAt: string;
  sessionId?: string | null;
  status: TickStatus;
};

/** One logbook read for the whole inbox, independent of recording dates and downloaded layouts. */
export async function readVideoTicksLocal(db: SqlExecutor, viewerId: string): Promise<VideoTick[] | null> {
  if (!(await canServeLocalUserData(db, viewerId))) {
    return null;
  }
  const owner = await getLocalUserId(db);
  if (owner !== viewerId) {
    return null;
  }
  const rows = await db.getAllAsync<Omit<VideoTick, 'isMirror'> & { isMirror: number | null }>(
    `WITH visible AS (
       SELECT ${VISIBLE_TICK_SQL} AS uuid FROM boardsesh_ticks t
       WHERE (t.user_id = ? OR t.user_id IS NULL)
         AND t.status IN ('flash', 'send', 'attempt')
         AND t.board_type IS NOT NULL AND t.climb_uuid IS NOT NULL
         AND t.angle IS NOT NULL AND t.climbed_at IS NOT NULL
       GROUP BY ${TICK_GROUP_SQL}
     )
     SELECT t.uuid, t.climb_uuid AS climbUuid, t.board_type AS boardType, t.angle, t.is_mirror AS isMirror,
       t.climbed_at AS climbedAt, t.session_id AS sessionId, t.status, c.name AS climbName, c.layout_id AS layoutId
     FROM visible JOIN boardsesh_ticks t ON t.uuid = visible.uuid
     LEFT JOIN board_climbs c ON c.board_type = t.board_type AND c.uuid = t.climb_uuid`,
    [owner],
  );
  if (!(await canServeLocalUserData(db, viewerId))) {
    return null;
  }
  return rows.map((row) => ({ ...row, isMirror: row.isMirror === 1 }));
}
