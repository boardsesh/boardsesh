import { sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { climbOpinionReadsEnabled } from '../climb-opinion-rollout';
import { retryOpinionBatch } from '../climb-opinions/retry-batch';
import { rowsOf } from '../util/rows';
import { nativeGrade, nativeStars } from './opinion-aggregates';
import { refreshOpinionStats } from './opinion-stats-update';
import { blendedQualityAverageSql } from './quality-blend';
import { deriveGradeFromTicksSql } from './real-catalog-data';
import type { ClimbStatsKey } from './recompute';

const maxKeys = 1000;
const batchSize = 200;

async function bounded<Result>(db: JobDatabase, run: (tx: JobDatabase) => Promise<Result>) {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SELECT set_config('statement_timeout', '4s', true),
        set_config('lock_timeout', '300ms', true), set_config('jit', 'off', true),
        set_config('max_parallel_workers_per_gather', '0', true)`);
      return run(tx);
    },
    { isolationLevel: 'repeatable read' },
  );
}

// Catalogue replacement can erase the totals themselves. Compare with the
// current decisions, including native attempts and withdrawals, even if no
// personal opinion needed repair. Limit the Kilter side to owned collisions.
async function discover(tx: JobDatabase) {
  const decisions = sql`r.board_type, r.climb_uuid, r.angle,
    CASE WHEN ${nativeStars} THEN r.rating END AS stars,
    CASE WHEN ${nativeGrade} THEN r.difficulty END AS grade`;
  const blend = blendedQualityAverageSql({
    upstreamQualityAverage: sql`s.upstream_quality_average`,
    boardseshQualitySum: sql`v.star_sum`,
    boardseshQualityCount: sql`v.star_count`,
  });
  return rowsOf<ClimbStatsKey>(
    await tx.execute(sql`
      WITH owned AS MATERIALIZED (
        SELECT board_type, uuid AS climb_uuid FROM board_climbs
        WHERE board_type IN ('moonboard', 'kilter') AND user_id IS NOT NULL
      ), collisions AS MATERIALIZED (
        SELECT s.* FROM owned JOIN board_climb_stats s USING (board_type, climb_uuid)
        WHERE s.board_type = 'kilter' AND s.upstream_quality_average IS NOT NULL
      ), decisions AS (
        SELECT ${decisions} FROM board_climb_ratings r WHERE r.board_type = 'moonboard'
        UNION ALL
        SELECT ${decisions} FROM collisions JOIN board_climb_ratings r USING (board_type, climb_uuid, angle)
        WHERE r.board_type = 'kilter'
      ), votes AS (
        SELECT board_type, climb_uuid, angle,
          SUM(stars)::double precision AS star_sum, NULLIF(COUNT(stars), 0) AS star_count,
          SUM(grade)::double precision AS grade_sum, NULLIF(COUNT(grade), 0) AS grade_count,
          AVG(stars)::double precision AS star_average, AVG(grade)::double precision AS grade_average
        FROM decisions WHERE stars IS NOT NULL OR grade IS NOT NULL GROUP BY 1, 2, 3
      ), imported AS (
        SELECT s.*, s.climb_uuid IN (SELECT climb_uuid FROM owned WHERE board_type = 'moonboard') AS owned
        FROM board_climb_stats s WHERE s.board_type = 'moonboard'
        UNION ALL
        SELECT s.*, TRUE FROM collisions s
      )
      SELECT s.board_type AS "boardType", s.climb_uuid AS "climbUuid", s.angle
      FROM imported s LEFT JOIN votes v USING (board_type, climb_uuid, angle)
      WHERE (s.boardsesh_quality_sum, s.boardsesh_quality_count,
             s.boardsesh_difficulty_sum, s.boardsesh_difficulty_count, s.quality_average)
        IS DISTINCT FROM (v.star_sum, v.star_count, v.grade_sum, v.grade_count,
                          CASE WHEN s.owned THEN v.star_average ELSE ${blend} END)
        OR (${deriveGradeFromTicksSql('s')} AND
            (s.display_difficulty, s.difficulty_average) IS DISTINCT FROM (v.grade_average, v.grade_average))
      ORDER BY 1, 2, 3 LIMIT ${maxKeys}`),
  );
}

/** Discover once per sweep. Each write re-reads votes and ownership under a
 * fresh snapshot, so an intervening import or tick cannot replay stale totals. */
export async function repairImportedStats(db: JobDatabase): Promise<number> {
  if (!climbOpinionReadsEnabled()) {
    return 0;
  }
  const keys = await bounded(db, discover);
  let changed = 0;
  for (let offset = 0; offset < keys.length; offset += batchSize) {
    const batch = keys.slice(offset, offset + batchSize);
    changed += await retryOpinionBatch(undefined, () =>
      bounded(db, (tx) => refreshOpinionStats(tx, batch, 'imported')),
    );
  }
  return changed;
}
