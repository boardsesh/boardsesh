SELECT 'generated_lists' AS section, jsonb_agg(summary) AS details FROM (
 SELECT p.generated_recommendation AS cohort, p.updated_at, count(pc.climb_uuid) AS climbs FROM playlists p LEFT JOIN playlist_climbs pc ON pc.playlist_id=p.id WHERE p.generated_recommendation IS NOT NULL GROUP BY p.id ORDER BY p.generated_recommendation
) summary
UNION ALL
SELECT 'stale_setters',jsonb_agg(summary) FROM (
 SELECT board_type,count(*) AS rows,count(*) FILTER(WHERE updated_at<now()-interval '7 days') AS older_than_7d,count(*) FILTER(WHERE updated_at<now()-interval '30 days') AS older_than_30d FROM board_setter_stats GROUP BY board_type
) summary
UNION ALL
SELECT 'lights_by_board',jsonb_agg(summary) FROM (
 SELECT board_type,count(*) AS rows,sum(send_count_30d) AS lights30,sum(sender_count_30d) AS people_climbs30 FROM board_climb_send_stats GROUP BY board_type
) summary;
