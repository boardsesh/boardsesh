import { canServeLocalUserData, getLocalUserId, OPINION_MODE_SQL, type SqlExecutor } from '@boardsesh/offline-sync';
import { toLogbookEntry, type LogbookEntry, type TickStatus } from '@boardsesh/board-react';
import { TICK_GROUP_SQL, VISIBLE_TICK_SQL } from './tick-twins-local';
import { tickRevisionKnownLocalSql } from './climb-revisions-local';

export type LocalTickRow = {
  opinion_mode: 'read' | 'off' | null;
  current_quality: number | null;
  current_difficulty: number | null;
  rating_updated_at: string | null;
  difficulty_updated_at: string | null;
  uuid: string;
  climb_uuid: string;
  angle: number;
  is_mirror: number | null;
  status: TickStatus;
  attempt_count: number | null;
  quality: number | null;
  difficulty: number | null;
  is_benchmark: number | null;
  comment: string | null;
  climbed_at: string;
  climb_revision: number | null;
  revision_known: number;
};

export function currentOpinionForTick(row: LocalTickRow, boardType: string): LogbookEntry['currentOpinion'] {
  // Explicit null clears an earlier cached opinion on a reads-off rollback.
  if (row.opinion_mode === 'off') {
    return null;
  }
  if (row.opinion_mode !== 'read' && !row.rating_updated_at && !row.difficulty_updated_at) {
    return undefined;
  }
  return {
    ...(row.opinion_mode !== 'read' && !row.difficulty_updated_at ? { partial: true as const } : {}),
    boardType,
    climbUuid: row.climb_uuid,
    angle: row.angle,
    quality: row.current_quality,
    difficulty: row.current_difficulty,
    ratingUpdatedAt: row.rating_updated_at,
    difficultyUpdatedAt: row.difficulty_updated_at,
  };
}

// Stay below SQLite's older 999-bound-parameter limit, including board/owner.
const UUIDS_PER_STATEMENT = 400;

/**
 * Complete, account-scoped ticks for a set of climbs, at every angle and mirror
 * direction. User-data sync is independent of board downloads. A declined
 * ownership/completeness gate returns null; a valid empty logbook returns [].
 *
 * Synced Aurora twins share the server's mutation group and its visible UUID.
 * The holds revision stays outside that key so a stamped copy can supply it
 * to its unstamped twin. A pending write with no known revision stays unknown,
 * rather than becoming an import with the implicit first holds revision.
 */
export async function readClimbTicksLocal(
  db: SqlExecutor,
  boardName: string,
  climbUuids: readonly string[],
  viewerId: string,
): Promise<LogbookEntry[] | null> {
  const rows = await readTickRowsLocal(db, boardName, climbUuids, viewerId);
  return (
    rows?.map((row) =>
      toLogbookEntry({
        uuid: row.uuid,
        climbUuid: row.climb_uuid,
        angle: row.angle,
        isMirror: row.is_mirror === 1,
        status: row.status,
        attemptCount: row.attempt_count ?? 1,
        quality: row.quality,
        currentOpinion: currentOpinionForTick(row, boardName),
        effectiveQuality: row.quality,
        difficulty: row.difficulty,
        comment: row.comment ?? '',
        climbedAt: row.climbed_at,
        climbRevision: row.revision_known ? row.climb_revision : undefined,
      }),
    ) ?? null
  );
}

/**
 * The shared, owner-guarded tick query behind the display reader and GET_TICKS.
 * Undefined UUIDs means every tick on the board; an empty list means no climbs.
 * A null result declines to serve rather than claiming the logbook is empty.
 */
export async function readTickRowsLocal(
  db: SqlExecutor,
  boardName: string,
  climbUuids: readonly string[] | undefined,
  viewerId: string,
): Promise<LocalTickRow[] | null> {
  if (!(await canServeLocalUserData(db, viewerId))) {
    return null;
  }
  const ownerUserId = await getLocalUserId(db);
  // Recheck the stamp after the asynchronous completeness gate. A sign-out
  // between those reads must not let the next owner's rows answer this query.
  if (ownerUserId !== viewerId) {
    return null;
  }
  const uniqueClimbUuids = climbUuids === undefined ? undefined : [...new Set(climbUuids)];
  const chunks: (string[] | undefined)[] = [];
  if (uniqueClimbUuids === undefined) {
    chunks.push(undefined);
  } else {
    for (let start = 0; start < uniqueClimbUuids.length; start += UUIDS_PER_STATEMENT) {
      chunks.push(uniqueClimbUuids.slice(start, start + UUIDS_PER_STATEMENT));
    }
  }
  const tickRows: LocalTickRow[] = [];
  for (const chunk of chunks) {
    const climbFilter = chunk ? `AND t.climb_uuid IN (${chunk.map(() => '?').join(', ')})` : '';
    const rows = await db.getAllAsync<LocalTickRow>(
      `WITH visible AS (
         SELECT ${VISIBLE_TICK_SQL} AS uuid, MAX(t.climb_revision) AS climb_revision,
           MAX(CASE WHEN ${tickRevisionKnownLocalSql('t')} THEN 1 ELSE 0 END) AS revision_known
         FROM boardsesh_ticks t
         WHERE t.board_type = ? ${climbFilter}
           AND (t.user_id = ? OR t.user_id IS NULL)
           AND t.status IN ('flash', 'send', 'attempt')
           AND t.climb_uuid IS NOT NULL AND t.angle IS NOT NULL AND t.climbed_at IS NOT NULL
         GROUP BY ${TICK_GROUP_SQL}
       )
       SELECT t.uuid, t.climb_uuid, t.angle, t.is_mirror, t.status, t.attempt_count,
         t.quality, t.difficulty, t.is_benchmark, t.comment, t.climbed_at,
         ${OPINION_MODE_SQL} AS opinion_mode,
         CASE WHEN ${OPINION_MODE_SQL} IS NOT 'off' THEN opinion.quality END AS current_quality,
         opinion.difficulty AS current_difficulty,
         opinion.rating_updated_at, opinion.difficulty_updated_at,
         visible.climb_revision, visible.revision_known
       FROM visible JOIN boardsesh_ticks t ON t.uuid = visible.uuid
       LEFT JOIN local_climb_opinions opinion ON opinion.board_type = t.board_type
         AND opinion.climb_uuid = t.climb_uuid AND opinion.angle = t.angle AND opinion.user_id = ?`,
      [boardName, ...(chunk ?? []), ownerUserId, ownerUserId],
    );
    for (const row of rows) {
      tickRows.push(row);
    }
  }
  // Do not publish a partially read batch after a wipe or re-stamp while the
  // SQLite statements yielded. The caller also fences credential changes.
  return (await canServeLocalUserData(db, viewerId)) ? tickRows : null;
}
