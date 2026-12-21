import { boardHidesWithdrawnClimbs, withdrawnClimbTombstoneSql } from '@boardsesh/offline-sync/withdrawn-climb';
import type { OfflineDatabase } from '@boardsesh/offline-sync';
import { localSprayGradeJoin } from './local-spray-stats';
import type { Climb } from '@boardsesh/shared-schema';
import {
  effectiveStatsSql,
  isDetailCrossAngleStats,
  mapRowToClimb,
  effectiveDisplayDifficultySql,
  type LocalClimbRow,
} from './search-climbs-local';

/**
 * On-device climb detail read (board_climbs ⋈ board_climb_stats ⋈
 * board_climb_grades at one angle), used when offline and the board is
 * downloaded. Mirrors the server's get-climb-by-uuid LEFT JOINs, including the
 * Boardsesh grade + confidence for the angle. `mirrored` isn't stored locally (it's a
 * queue/playback property, not a climb column), so it's reported false; the
 * detail-screen satellite data (comments, beta, similar climbs, stats history)
 * is network-only and the caller hides it offline.
 *
 * No is_hidden predicate, matching the server's getClimbByUuid: opening a climb
 * directly still works after the community hides it. The flag rides along on the
 * row so the caller can say so. A redacted catalogue sync marker is an
 * exception: it identifies a withdrawn upstream Quantum route.
 *
 * A draft opens only for its owner, as on the server. `viewerId` is the signed-in
 * account (the live token, not the owner stamp). The board sync sends a draft to
 * its owner alone, but a phone can still hold someone else's: the previous
 * account's drafts survive the sign-out wipe that keeps the catalogue, and a phone
 * that pulled before that rule kept what it had, including drafts with no
 * Boardsesh owner. Those rows stay on disk and read as missing here, so online the
 * request goes to the server, which decides. Nothing on the phone writes a draft
 * into `board_climbs` itself: every row comes from the server, owner included.
 *
 * The send and attempt counts read the viewer's ticks only (`user_id = viewerId`,
 * or no `user_id` for this device's own offline writes), like every other local
 * tick read (docs/data/offline-reads.md, the auth-scoping contract).
 */
export type GetClimbLocalInput = {
  boardName: string;
  layoutId: number;
  angle: number;
  climbUuid: string;
  viewerId: string | null;
};

export async function getClimbLocal(db: OfflineDatabase, input: GetClimbLocalInput): Promise<Climb | null> {
  const { boardName, layoutId, angle, climbUuid, viewerId } = input;
  // Cross-angle whenever the board is angle-bound, whatever the list did (issue
  // #5405), mirroring the server's `resolveDetailCrossAngleStats`. A Woods list is
  // restricted to the browsed angle unless it opts in (#5642), but a climb set at
  // another angle still reaches this read — a by-name search, an opted-in list, a
  // playlist — and must open with its set-angle grade, badged, rather than blank.
  const crossAngle = isDetailCrossAngleStats(boardName);
  const eff = (column: Parameters<typeof effectiveStatsSql>[0]) => effectiveStatsSql(column, crossAngle, boardName);
  const setAngleJoin = crossAngle
    ? `LEFT JOIN board_climb_stats s_set
      ON s_set.climb_uuid = c.uuid AND s_set.board_type = ? AND s_set.angle = c.angle`
    : '';
  const gradeAngleSql = crossAngle ? 'COALESCE(s.angle, s_set.angle, ?)' : '?';
  const localGrade = localSprayGradeJoin(boardName, angle, viewerId);
  const query = `
    SELECT
      c.uuid, c.setter_username, c.user_id, c.name, c.description, c.frames, c.is_draft, c.is_hidden,
      EXISTS (SELECT 1 FROM pending_mutations mutation WHERE mutation.table_name = 'board_climbs'
        AND mutation.entity_key = 'climb:' || c.board_type || ':' || c.uuid) AS local_write_pending,
      c.missing_hold_count, c.holds_revision_number, c.characteristics,
      c.controller_route_uuid, c.created_at, c.published_at, c.frames_count, c.frames_pace, c.compatible_size_ids,
      ${eff('ascensionist_count')} AS ascensionist_count,
      ${effectiveDisplayDifficultySql(boardName, crossAngle)} AS display_difficulty,
      ${eff('difficulty_average')} AS difficulty_average,
      ${eff('quality_average')} AS quality_average,
      ${eff('benchmark_difficulty')} AS benchmark_difficulty,
      ${eff('angle')} AS stats_angle,
      COALESCE(g.universal_grade, g.local_grade) AS boardsesh_difficulty,
      g.confidence AS boardsesh_confidence,
      (SELECT COUNT(*) FROM boardsesh_ticks t
        WHERE t.climb_uuid = c.uuid AND t.board_type = ? AND t.angle = ? AND t.status IN ('flash', 'send')
          AND (t.user_id = ? OR t.user_id IS NULL)) AS user_ascents,
      (SELECT COUNT(*) FROM boardsesh_ticks t
        WHERE t.climb_uuid = c.uuid AND t.board_type = ? AND t.angle = ? AND t.status = 'attempt'
          AND (t.user_id = ? OR t.user_id IS NULL)) AS user_attempts
    FROM board_climbs c
    LEFT JOIN board_climb_stats s
      ON s.climb_uuid = c.uuid AND s.board_type = ? AND s.angle = ?
    ${setAngleJoin}
    LEFT JOIN board_climb_grades g
      ON g.climb_uuid = c.uuid AND g.board_type = ? AND g.angle = ${gradeAngleSql}
    ${localGrade.sql}
    WHERE c.uuid = ? AND c.board_type = ? AND c.layout_id = ?
      AND (COALESCE(c.is_draft, 0) = 0 OR c.user_id = ?
        OR (c.board_type = 'spray' AND EXISTS (SELECT 1 FROM spray_walls wall WHERE wall.layout_id = c.layout_id)))
      ${boardHidesWithdrawnClimbs(boardName) ? `AND (${withdrawnClimbTombstoneSql('c.')}) IS NOT TRUE` : ''}
    LIMIT 1
  `;
  // Bind order follows the SQL text: the two tick subqueries, the stats join, the
  // optional set-angle join, the grades join, then the WHERE.
  const binds = [
    boardName,
    angle,
    viewerId,
    boardName,
    angle,
    viewerId,
    boardName,
    angle,
    ...(crossAngle ? [boardName] : []),
    boardName,
    angle,
    ...localGrade.binds,
    climbUuid,
    boardName,
    layoutId,
    viewerId,
  ];
  const row = await db.getFirstAsync<LocalClimbRow>(query, binds);
  if (!row) {
    return null;
  }

  const climb = mapRowToClimb(row, boardName, layoutId, angle);
  // `description` now comes straight out of mapRowToClimb (the search read
  // carries it too since #4494), so only `mirrored` is patched on here.
  return { ...climb, mirrored: false };
}
