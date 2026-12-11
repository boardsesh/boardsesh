SELECT 'ticks_by_board_origin' AS section, jsonb_agg(summary) AS details FROM (
 SELECT board_type,origin,count(*) AS rows,count(DISTINCT user_id) AS users,min(climbed_at) AS first_climb,max(climbed_at) AS last_climb, count(*) FILTER (WHERE created_at >= '2026-10-01') AS ingested_since_oct FROM boardsesh_ticks GROUP BY board_type,origin
) summary
UNION ALL
SELECT 'history',jsonb_agg(summary) FROM (
 SELECT board_type,count(*) AS rows,min(created_at) AS first_snapshot,max(created_at) AS last_snapshot,count(DISTINCT created_at::date) AS snapshot_days FROM board_climb_stats_history GROUP BY board_type
) summary
UNION ALL
SELECT 'catalog',jsonb_agg(summary) FROM (
 SELECT board_type,layout_id,count(*) AS climbs FROM board_climbs WHERE is_listed AND NOT is_draft AND NOT is_hidden GROUP BY board_type,layout_id
) summary
UNION ALL
SELECT 'aggregates',jsonb_agg(summary) FROM (
 SELECT 'setters' AS name,count(*) AS rows,min(updated_at) AS oldest,max(updated_at) AS newest FROM board_setter_stats
 UNION ALL SELECT 'lights',count(*),min(updated_at),max(updated_at) FROM board_climb_send_stats
) summary;
