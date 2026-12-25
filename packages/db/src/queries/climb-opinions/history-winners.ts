import { sql, type SQL } from 'drizzle-orm';
import { climbAliasTarget } from '../aliases';
import { validDifficulties } from './legacy';

// A missing alias keeps the original ID (possibly a missing receipt tick).
// A known alias that has no terminal climb cannot receive a historical vote.
export function historyAlias(board: SQL, climb: SQL): SQL {
  const target = climbAliasTarget(sql`direct.board_type`, sql`direct.alias_uuid`, sql`direct.canonical_uuid`);
  return sql`
    -- Each key is unique. LIMIT prevents a hash join scanning the entire
    -- alias catalogue for one logbook. Resolve any chain just once per row.
    LEFT JOIN LATERAL (
      SELECT board_type, alias_uuid, canonical_uuid FROM board_climb_aliases
      WHERE board_type = ${board} AND alias_uuid = ${climb} LIMIT 1
    ) direct ON true
    JOIN LATERAL (
      SELECT CASE WHEN direct.alias_uuid IS NULL THEN ${climb} ELSE ${target} END AS canonical_uuid LIMIT 1
    ) a ON direct.alias_uuid IS NULL OR a.canonical_uuid IS NOT NULL`;
}

// The caller supplies verified evidence. History and companion repair must
// choose the same independent winner for each field on ties.
export function opinionWinners() {
  return sql`
    stars AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, rating, origin AS rating_origin, decided_at AS rating_updated_at,
        provider_id AS rating_kilter_id,
        CASE WHEN origin IN ('aurora_pull','json_import','moonboard_import') THEN uuid END AS rating_tick_uuid
      FROM verified WHERE rating BETWEEN 1 AND 5
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC,
        provider_id ASC NULLS LAST, uuid DESC NULLS LAST, legacy_uuid DESC NULLS LAST
    ),
    grades AS (
      SELECT DISTINCT ON (user_id, board_type, climb_uuid, angle)
        user_id, board_type, climb_uuid, angle, difficulty, origin AS difficulty_origin,
        decided_at AS difficulty_updated_at, status AS difficulty_status, board_id AS difficulty_board_id,
        provider_id AS difficulty_kilter_id,
        CASE WHEN origin IN ('aurora_pull','json_import','moonboard_import') THEN uuid END AS difficulty_tick_uuid
      FROM verified WHERE difficulty IN (${validDifficulties})
      ORDER BY user_id, board_type, climb_uuid, angle, decided_at DESC, (origin = 'native') DESC,
        provider_id ASC NULLS LAST, uuid DESC NULLS LAST
    ),
    candidates AS (
      SELECT * FROM stars FULL JOIN grades USING (user_id, board_type, climb_uuid, angle)
    )`;
}
