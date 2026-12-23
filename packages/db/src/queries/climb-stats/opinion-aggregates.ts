import { sql, type SQL } from 'drizzle-orm';
import { climbOpinionReadsEnabled } from '../climb-opinion-rollout';

type Key = { boardType: SQL; climbUuid: SQL; angle: SQL };

// An imported decision on one field can coexist with a native decision
// on the other. Only the native field counts towards public stats.
export const nativeStars = sql`r.rating_origin = 'native' AND r.rating_updated_at IS NOT NULL AND r.rating BETWEEN 1 AND 5`;
export const nativeGrade = sql`r.difficulty_origin = 'native' AND r.difficulty_updated_at IS NOT NULL AND r.difficulty IS NOT NULL`;

const hasNativeOpinion = sql`((${nativeStars}) OR (${nativeGrade}))`;

function matches(key: Key) {
  return sql`r.board_type = ${key.boardType} AND r.climb_uuid = ${key.climbUuid} AND r.angle = ${key.angle}`;
}

export function opinionSeed(key: Key, currentOpinions = climbOpinionReadsEnabled()) {
  if (!currentOpinions) {
    return sql``;
  }
  return sql`OR EXISTS (
    SELECT 1 FROM board_climb_ratings r WHERE ${matches(key)} AND ${hasNativeOpinion}
 )`;
}

/** One physical row per climber. Keep the single-key aggregate ungrouped so
 * withdrawing the last vote still yields one row with null averages. Bulk
 * callers LEFT JOIN to keys with no native opinions, avoiding empty groups. */
export function opinionAggregates(key?: Key) {
  return sql`bs_quality AS (
  SELECT ${key ? sql`` : sql`r.board_type, r.climb_uuid, r.angle,`}
    AVG(r.difficulty) FILTER (WHERE ${nativeGrade}) AS avg_difficulty,
    AVG(r.rating) FILTER (WHERE ${nativeStars}) AS avg_quality,
    SUM(r.rating) FILTER (WHERE ${nativeStars})::double precision AS bs_quality_sum,
    COUNT(*) FILTER (WHERE ${nativeStars}) AS bs_quality_count,
    SUM(r.difficulty) FILTER (WHERE ${nativeGrade})::double precision AS bs_difficulty_sum,
    COUNT(*) FILTER (WHERE ${nativeGrade}) AS bs_difficulty_count
  FROM board_climb_ratings r
  ${
    key
      ? sql`WHERE ${matches(key)}`
      : sql`
    JOIN keys k ON k.board_type = r.board_type AND k.climb_uuid = r.climb_uuid AND k.angle = r.angle
    WHERE ${hasNativeOpinion}
    GROUP BY r.board_type, r.climb_uuid, r.angle`
  }
 )`;
}

/** The last withdrawal clears both columns for its field. Rollback restores the
 * legacy, catalogue-only star totals and removes all opinion grade totals. */
export function opinionTotals(currentOpinions: boolean, owned: SQL) {
  if (currentOpinions) {
    return sql`boardsesh_quality_sum = bq.bs_quality_sum,
               boardsesh_quality_count = NULLIF(bq.bs_quality_count, 0),
               boardsesh_difficulty_sum = bq.bs_difficulty_sum,
               boardsesh_difficulty_count = NULLIF(bq.bs_difficulty_count, 0)`;
  }
  return sql`boardsesh_quality_sum = CASE WHEN ${owned} THEN NULL ELSE bq.bs_quality_sum END,
             boardsesh_quality_count = CASE WHEN ${owned} THEN NULL ELSE NULLIF(bq.bs_quality_count, 0) END,
             boardsesh_difficulty_sum = NULL,
             boardsesh_difficulty_count = NULL`;
}
