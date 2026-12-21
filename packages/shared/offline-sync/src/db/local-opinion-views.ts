// A pull can advance its cursor while a tick is waiting for acknowledgement.
// Keep board_climb_ratings exclusively server-owned. Both the form and the
// list look through the same queue projection, so acknowledging, rejecting or
// discarding an operation reveals the base without another pull. A later edit
// wins only for the fields it touched, including an explicit withdrawal.
//
// A one-time replay on v16 upgrades also repairs pre-canonical tick keys and
// cached votes written by older bundles. Rewind before creating the view so
// an interrupted install can only repeat this step. Never clear the outbox.
export const LOCAL_OPINION_VIEWS = `
-- Before this upgrade some revisions came from a device clock. Keep the
-- cached values readable, but let the first trusted revision replace them.
UPDATE board_climb_ratings SET updated_at = NULL
 WHERE NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'local_climb_opinions');
DELETE FROM sync_meta
 WHERE key IN ('checkpoint:boardsesh_ticks', 'checkpoint:board_climb_ratings')
   AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'local_climb_opinions');

CREATE VIEW IF NOT EXISTS pending_climb_opinions AS
WITH queued AS (
  SELECT mutation.id, owner.value AS user_id,
    json_extract(payload, '$.boardType') AS board_type,
    COALESCE(tick.climb_uuid, json_extract(payload, '$.climbUuid')) AS climb_uuid,
    json_extract(payload, '$.angle') AS angle,
    -- An old bundle could miss a sibling under the canonical UUID when
    -- deciding that an alias move vacated an angle. Recheck after remapping.
    CASE WHEN tick.climb_uuid <> json_extract(payload, '$.climbUuid') AND EXISTS (
      SELECT 1 FROM boardsesh_ticks sibling
      WHERE sibling.board_type = tick.board_type AND sibling.climb_uuid = tick.climb_uuid
        AND sibling.angle = json_extract(payload, '$.vacatedAngle') AND sibling.uuid <> tick.uuid
        AND (sibling.user_id = owner.value OR sibling.user_id IS NULL)
    ) THEN NULL ELSE json_extract(payload, '$.vacatedAngle') END AS vacated_angle,
    COALESCE(json_extract(payload, '$.opinionAt'), mutation.created_at) AS decision_at,
    json_extract(payload, '$.qualityOpinionAt') AS quality_decision_at,
    json_extract(payload, '$.quality') AS quality,
    json_extract(payload, '$.difficulty') AS difficulty,
    json_extract(payload, '$.qualityEdited') AS quality_edited,
    json_extract(payload, '$.difficultyEdited') AS difficulty_edited
  FROM pending_mutations mutation
  JOIN sync_meta owner ON owner.key = 'local_user_id'
  LEFT JOIN boardsesh_ticks tick ON tick.uuid = COALESCE(mutation.entity_key, mutation.idempotency_key)
    AND (tick.user_id IS NULL OR tick.user_id = owner.value)
  WHERE mutation.table_name = 'boardsesh_ticks' AND mutation.status = 'pending' AND json_valid(payload)
), decisions AS (
  SELECT id, user_id, board_type, climb_uuid, angle, quality, difficulty,
    CASE WHEN quality_edited THEN COALESCE(quality_decision_at,decision_at) END AS rating_updated_at,
    CASE WHEN difficulty_edited THEN decision_at END AS difficulty_updated_at
  FROM queued WHERE quality_edited OR difficulty_edited
  UNION ALL
  SELECT id, user_id, board_type, climb_uuid, vacated_angle, NULL, NULL, decision_at, decision_at
  FROM queued WHERE vacated_angle IS NOT NULL
), latest AS (
  SELECT user_id, board_type, climb_uuid, angle,
    MAX(CASE WHEN rating_updated_at IS NOT NULL THEN id END) AS rating_id,
    MAX(CASE WHEN difficulty_updated_at IS NOT NULL THEN id END) AS difficulty_id
  FROM decisions GROUP BY user_id, board_type, climb_uuid, angle
)
SELECT latest.user_id, latest.board_type, latest.climb_uuid, latest.angle,
  stars.quality, grade.difficulty, stars.rating_updated_at, grade.difficulty_updated_at
FROM latest
LEFT JOIN decisions stars ON stars.id = latest.rating_id AND stars.angle = latest.angle
LEFT JOIN decisions grade ON grade.id = latest.difficulty_id AND grade.angle = latest.angle;

CREATE VIEW IF NOT EXISTS local_climb_opinions AS
WITH pending AS MATERIALIZED (SELECT * FROM pending_climb_opinions)
SELECT user_id, board_type, climb_uuid, angle,
  CASE WHEN pending.rating_updated_at IS NOT NULL THEN pending.quality ELSE base.quality END AS quality,
  CASE WHEN pending.difficulty_updated_at IS NOT NULL THEN pending.difficulty ELSE base.difficulty END AS difficulty,
  COALESCE(pending.rating_updated_at, base.rating_updated_at) AS rating_updated_at,
  COALESCE(pending.difficulty_updated_at, base.difficulty_updated_at) AS difficulty_updated_at
FROM pending LEFT JOIN board_climb_ratings base USING (user_id, board_type, climb_uuid, angle)
UNION ALL
SELECT user_id, board_type, climb_uuid, angle, quality, difficulty, rating_updated_at, difficulty_updated_at
FROM board_climb_ratings base
WHERE NOT EXISTS (
  SELECT 1 FROM pending WHERE pending.user_id = base.user_id AND pending.board_type = base.board_type
    AND pending.climb_uuid = base.climb_uuid AND pending.angle = base.angle
);`;
