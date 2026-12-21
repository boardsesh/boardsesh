import { sql, type SQL } from 'drizzle-orm';
import { climbOpinionReadsEnabled } from '../climb-opinion-rollout';

type Key = { boardType: SQL; climbUuid: SQL; angle: SQL };

// Each field has its own provenance. A detached Kilter grade can coexist
// with native stars. A withdrawal has a decision clock and a null value.
const stars = sql`r.rating_updated_at IS NOT NULL AND r.rating BETWEEN 1 AND 5
  AND (r.kilter_detached_at IS NULL OR r.rating_origin <> 'kilter_pull')`;
const grade = sql`r.difficulty_updated_at IS NOT NULL AND r.difficulty IS NOT NULL
  AND (r.kilter_detached_at IS NULL OR r.difficulty_origin <> 'kilter_pull')`;

function matches(key: Key) {
  return sql`r.board_type = ${key.boardType} AND r.climb_uuid = ${key.climbUuid} AND r.angle = ${key.angle}`;
}

export function opinionSeed(key: Key, currentOpinions = climbOpinionReadsEnabled()) {
  if (!currentOpinions) {
    return sql``;
  }
  return sql`OR EXISTS (
    SELECT 1 FROM board_climb_ratings r WHERE ${matches(key)} AND ((${stars}) OR (${grade}))
 )`;
}

/** One physical row per climber. Keep the single-key aggregate ungrouped so
 * withdrawing the last vote still yields one row with null averages. */
export function opinionAggregates(key?: Key) {
  return sql`bs_quality AS (
  SELECT ${key ? sql`` : sql`r.board_type, r.climb_uuid, r.angle,`}
    AVG(r.difficulty) FILTER (WHERE ${grade}) AS avg_difficulty,
    AVG(r.rating) FILTER (WHERE ${stars}) AS avg_quality,
    COUNT(*) FILTER (WHERE ${stars}) AS all_voters,
    SUM(r.rating) FILTER (WHERE ${stars} AND r.rating_origin='native')::double precision AS bs_quality_sum,
    COUNT(*) FILTER (WHERE ${stars} AND r.rating_origin='native') AS bs_quality_count
  FROM board_climb_ratings r
  ${
    key
      ? sql`WHERE ${matches(key)}`
      : sql`
    JOIN keys k ON k.board_type = r.board_type AND k.climb_uuid = r.climb_uuid AND k.angle = r.angle
    GROUP BY r.board_type, r.climb_uuid, r.angle`
  }
 )`;
}
