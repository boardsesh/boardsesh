import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { RolloutError } from '../climb-opinion-rollout';
import { rowsOf } from '../util/rows';
import { climberVoteGradeArms } from './climber-vote-grade';
import { opinionAggregates } from './opinion-aggregates';
import { blendedQualityAverageSql } from './quality-blend';
import { deriveGradeFromTicksSql, ownedGradeIsOursSql } from './real-catalog-data';
import { recomputeClimbStatsBulk, type ClimbStatsKey } from './recompute';

// Scan ahead through catalogue-only stretches. Each rating key is a candidate
// (including withdrawals and imports), so reading the first batchSize of those
// is sufficient. Never checkpoint past the last key in the bounded stats scan.
const scanSize = 2500;
const batchSize = 250;

export async function opinionPage(db: JobDatabase, after?: ClimbStatsKey) {
  const next = after
    ? sql`WHERE (board_type,climb_uuid,angle) > (${after.boardType},${after.climbUuid},${after.angle})`
    : sql``;
  return rowsOf<ClimbStatsKey>(
    await db.execute(sql`
      WITH scanned AS MATERIALIZED (
        SELECT board_type,climb_uuid,angle,bool_or(candidate) AS candidate FROM (
          (SELECT DISTINCT board_type,climb_uuid,angle,TRUE AS candidate
             FROM board_climb_ratings ${next} ORDER BY 1,2,3 LIMIT ${batchSize})
          UNION ALL
          (SELECT board_type,climb_uuid,angle,
             boardsesh_quality_count IS NOT NULL OR boardsesh_quality_sum IS NOT NULL
             OR boardsesh_difficulty_count IS NOT NULL OR boardsesh_difficulty_sum IS NOT NULL
             OR tick_graded_at IS NOT NULL OR board_type = 'spray'
             OR quality_average IS DISTINCT FROM NULLIF(upstream_quality_average,0)
             OR ((display_difficulty IS NOT NULL OR difficulty_average IS NOT NULL OR quality_average IS NOT NULL)
                 AND EXISTS (SELECT 1 FROM board_climbs bc
                             WHERE bc.board_type=s.board_type AND bc.uuid=s.climb_uuid AND bc.user_id IS NOT NULL))
             AS candidate
           FROM board_climb_stats s ${next} ORDER BY 1,2,3 LIMIT ${scanSize})
        ) streams GROUP BY 1,2,3 ORDER BY 1,2,3 LIMIT ${scanSize}
      )
      SELECT board_type AS "boardType",climb_uuid AS "climbUuid",angle FROM (
        SELECT board_type,climb_uuid,angle FROM scanned WHERE candidate
        UNION
        (SELECT board_type,climb_uuid,angle FROM scanned ORDER BY 1 DESC,2 DESC,3 DESC LIMIT 1)
      ) batch ORDER BY 1,2,3 LIMIT ${batchSize}`),
  );
}

type Repair = ClimbStatsKey & { missing: boolean; unsafe: boolean };

// Run inside the checkpoint's repeatable-read transaction. Existing rows need
// no tick, sender or first-ascent queries. A concurrent write to a row we
// update causes a serialization retry with a fresh snapshot.
export async function refreshOpinionStats(
  tx: JobDatabase,
  keys: ClimbStatsKey[],
  scope: 'rebuild' | 'imported' = 'rebuild',
): Promise<number> {
  const vote = climberVoteGradeArms(
    keys.map((key) => key.boardType),
    { boardType: sql`k.board_type`, climbUuid: sql`k.climb_uuid`, angle: sql`k.angle` },
    's',
    true,
  );
  // A Grips alias can carry a manufacturer grade even on an owned canonical.
  // During import repair protect unmarked grades and recheck eligibility here,
  // since a stats row can change or disappear after the discovery snapshot.
  const imported = scope === 'imported';
  const derive = imported
    ? deriveGradeFromTicksSql('s')
    : sql`${ownedGradeIsOursSql('bc')} OR ${deriveGradeFromTicksSql('s')}`;
  const normalizeOwned = imported
    ? sql`bc.user_id IS NOT NULL AND bq.avg_quality IS NOT NULL AND s.quality_average IS DISTINCT FROM bq.avg_quality`
    : sql`bc.user_id IS NOT NULL`;
  const protectGrade = imported ? sql`TRUE` : sql`bc.user_id IS NULL`;
  const eligible = imported
    ? sql`WHERE s.board_type = 'moonboard'
        OR (s.board_type = 'kilter' AND bc.user_id IS NOT NULL AND s.upstream_quality_average IS NOT NULL)`
    : sql``;
  const blend = blendedQualityAverageSql({
    upstreamQualityAverage: sql`s.upstream_quality_average`,
    boardseshQualitySum: sql`bq.bs_quality_sum`,
    boardseshQualityCount: sql`bq.bs_quality_count`,
  });
  const repairs = rowsOf<Repair>(
    await tx.execute(sql`
      WITH keys AS (
        SELECT "boardType" AS board_type, "climbUuid" AS climb_uuid, angle
        FROM jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS input("boardType" text,"climbUuid" text,angle int)
      ), ${opinionAggregates()},
      projected AS MATERIALIZED (
        SELECT k.*, s.board_type IS NULL AS missing,
               s.ascensionist_count AS sends, s.fa_username, s.fa_at,
               s.display_difficulty AS previous_grade, s.difficulty_average AS previous_average,
               ${protectGrade} AND s.tick_graded_at IS NULL AND (s.display_difficulty IS NOT NULL OR s.difficulty_average IS NOT NULL)
                 AND k.board_type <> 'spray' AS manufacturer,
               bq.bs_quality_sum AS star_sum, NULLIF(bq.bs_quality_count,0) AS star_count,
               bq.bs_difficulty_sum AS grade_sum, NULLIF(bq.bs_difficulty_count,0) AS grade_count,
               CASE WHEN bc.user_id IS NOT NULL THEN bq.avg_quality ELSE ${blend} END AS stars,
               CASE WHEN ${normalizeOwned} THEN TRUE ELSE s.quality_normalized END AS normalized,
               CASE ${vote.grade} WHEN ${derive} THEN bq.avg_difficulty ELSE s.difficulty_average END AS average,
               CASE ${vote.grade} WHEN ${derive} THEN bq.avg_difficulty ELSE s.display_difficulty END AS grade,
               CASE ${vote.gradedAt} WHEN ${derive} THEN
                 CASE WHEN bq.avg_difficulty IS NOT NULL THEN now() AT TIME ZONE 'UTC' END
                 ELSE s.tick_graded_at END AS graded_at
        FROM keys k
        LEFT JOIN board_climb_stats s USING (board_type,climb_uuid,angle)
        LEFT JOIN bs_quality bq USING (board_type,climb_uuid,angle)
        LEFT JOIN board_climbs bc ON bc.board_type=k.board_type AND bc.uuid=k.climb_uuid
        ${eligible}
      ), changed AS (
        UPDATE board_climb_stats s SET
          boardsesh_quality_sum=p.star_sum, boardsesh_quality_count=p.star_count,
          boardsesh_difficulty_sum=p.grade_sum, boardsesh_difficulty_count=p.grade_count,
          quality_average=p.stars, quality_normalized=p.normalized,
          display_difficulty=p.grade, difficulty_average=p.average, tick_graded_at=p.graded_at
        FROM projected p
        WHERE (s.board_type,s.climb_uuid,s.angle)=(p.board_type,p.climb_uuid,p.angle)
          AND (s.boardsesh_quality_sum,s.boardsesh_quality_count,s.boardsesh_difficulty_sum,s.boardsesh_difficulty_count,
               s.quality_average,s.quality_normalized,s.display_difficulty,s.difficulty_average,s.tick_graded_at IS NULL)
          IS DISTINCT FROM (p.star_sum,p.star_count,p.grade_sum,p.grade_count,
                            p.stars,p.normalized,p.grade,p.average,p.graded_at IS NULL)
        RETURNING p.board_type,p.climb_uuid,p.angle,
          (s.ascensionist_count,s.fa_username,s.fa_at) IS DISTINCT FROM (p.sends,p.fa_username,p.fa_at)
          OR (p.manufacturer AND (s.display_difficulty,s.difficulty_average,s.tick_graded_at)
            IS DISTINCT FROM (p.previous_grade,p.previous_average,NULL::timestamp)) AS unsafe
      )
      SELECT board_type AS "boardType",climb_uuid AS "climbUuid",angle,TRUE AS missing,FALSE AS unsafe
        FROM projected WHERE missing
      UNION ALL
      SELECT board_type,climb_uuid,angle,FALSE,unsafe FROM changed`),
  );
  if (repairs.some(({ unsafe }) => unsafe)) {
    throw new RolloutError('Unexpected send, first ascent or manufacturer grade change. Batch rolled back.');
  }
  // Missing rows can represent real historical sends. Let the guarded seed
  // establish their counts and FA, or decline a phantom key, in this snapshot.
  const missing = repairs.filter((row) => row.missing);
  if (missing.length) {
    await recomputeClimbStatsBulk(tx, missing, true);
  }
  return repairs.length - missing.length;
}
