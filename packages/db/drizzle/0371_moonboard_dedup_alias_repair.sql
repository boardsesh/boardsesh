-- Custom SQL migration file, put your code below! --
--
-- Restore the redirects 0163_merge_moonboard_duplicates meant to write.
--
-- 0163 unlisted the losing row of each duplicate MoonBoard catalogue group and
-- inserted its redirect with ON CONFLICT DO NOTHING. An earlier catalogue
-- import had already given every one of those rows a self-alias
-- (alias_uuid = canonical_uuid), so the conflict swallowed the redirect: the
-- row went unlisted but still resolved to itself. 0193 and 0223 only consider
-- listed rows, so neither repaired it.
--
-- The catalogue import then refuses these problems. It matches the problem's
-- holds to the listed twin, sees an owned row that neither is that twin nor
-- redirects to it, and skips the problem as hijacked before it writes the
-- problem's id-based alias. Anything resolving a problem through its legacy
-- per-angle uuid lands on the unlisted row.
--
-- A row is repaired only when all of these hold:
--   * Source: an unlisted MoonBoard catalogue row (no owner, not
--     Boardsesh-authored, not a draft, single-frame) whose alias is missing or
--     points at itself, and that no other alias points at (a redirect would
--     otherwise become a two-hop chain, and the app resolves one hop).
--   * Twin: exactly one listed catalogue row on the same layout has the same
--     live hold signature (the definition 0193 and 0223 use, computed from
--     board_climb_holds), and it is a live root: not redirected, not
--     Boardsesh-authored, not a draft, single-frame. Every listed catalogue row
--     counts toward "exactly one", so any other listed row makes it ambiguous.
--   * Provenance: the source belonged to a group 0163 could form. Another
--     catalogue row shares its (layout_id, hold_fingerprint, angle), the key
--     0163 grouped on, and that row is the twin or redirects to it. This keeps
--     out rows unlisted for other reasons, such as a problem upstream withdrew.
-- Anything else is left alone and counted in the closing notice.
--
-- The upsert only overwrites a row where canonical_uuid = alias_uuid, and that
-- check runs against the latest committed row, so a real redirect, including
-- one a concurrent import commits, is never replaced. The same statement
-- re-checks the twin and the inbound-alias rule against its own snapshot.
-- Nothing is deleted; climb rows, stats, ticks and listing are unchanged.
--
-- Idempotent without a guard row: a repaired row no longer has a self-alias,
-- so applying this again by hand selects nothing.
--
-- Size and locks: one upsert keyed on the board_climb_aliases primary key,
-- bounded by the rows 0163 unlisted. It takes ROW EXCLUSIVE on the table and
-- row locks on those rows, with no DDL and no index build, so the large-table
-- CONCURRENTLY guidance does not apply. The signature scan reads
-- board_climb_holds for MoonBoard (as 0193 and 0223 did) without blocking
-- writers, but it lengthens the migrator transaction: do not ship this with a
-- migration that takes a strong lock. At commit, each repaired row fires the
-- deferred alias triggers: the logbook fan-out (an index lookup on ticks) and
-- the partner-session log (two JSONB containment scans over the workout
-- tables, which have no GIN index).
--
-- After this deploys, re-run the MoonBoard catalogue import so the skipped
-- problems get their id-based aliases (docs/data/moonboard-catalog-import.md).

DO $$
DECLARE
  v_selected bigint;
  v_repaired bigint;
  v_no_twin bigint;
  v_ambiguous bigint;
  v_not_merged bigint;
  v_inbound bigint;
BEGIN
  -- DROP first so a manual re-application inside one transaction still runs.
  DROP TABLE IF EXISTS pg_temp._mar_fingerprints, pg_temp._mar_sources, pg_temp._mar_twins,
    pg_temp._mar_matches, pg_temp._mar_map;

  CREATE TEMP TABLE _mar_fingerprints ON COMMIT DROP AS
    SELECT climb_uuid,
           string_agg(hold_id::text || ':' || hold_state, ',' ORDER BY hold_id) AS fp
      FROM board_climb_holds
     WHERE board_type = 'moonboard'
     GROUP BY climb_uuid;

  CREATE TEMP TABLE _mar_sources ON COMMIT DROP AS
    SELECT bc.uuid, bc.layout_id, bc.hold_fingerprint, bc.angle, f.fp
      FROM board_climbs bc
      JOIN _mar_fingerprints f ON f.climb_uuid = bc.uuid
      LEFT JOIN board_climb_aliases a
        ON a.board_type = 'moonboard' AND a.alias_uuid = bc.uuid
     WHERE bc.board_type = 'moonboard'
       AND bc.user_id IS NULL
       AND NOT bc.is_boardsesh_authored
       AND bc.is_draft IS NOT TRUE
       AND COALESCE(bc.frames_count, 1) = 1
       AND bc.is_listed = false
       AND (a.alias_uuid IS NULL OR a.canonical_uuid = a.alias_uuid);

  CREATE TEMP TABLE _mar_twins ON COMMIT DROP AS
    SELECT bc.uuid, bc.layout_id, f.fp,
           (a.alias_uuid IS NULL OR a.canonical_uuid = a.alias_uuid)
             AND NOT bc.is_boardsesh_authored
             AND bc.is_draft IS NOT TRUE
             AND COALESCE(bc.frames_count, 1) = 1 AS live_root
      FROM board_climbs bc
      JOIN _mar_fingerprints f ON f.climb_uuid = bc.uuid
      LEFT JOIN board_climb_aliases a
        ON a.board_type = 'moonboard' AND a.alias_uuid = bc.uuid
     WHERE bc.board_type = 'moonboard'
       AND bc.user_id IS NULL
       AND bc.is_listed = true;

  CREATE TEMP TABLE _mar_matches ON COMMIT DROP AS
    SELECT s.uuid AS alias_uuid,
           count(t.uuid) AS twin_count,
           bool_and(t.live_root) AS live_root,
           min(t.uuid) AS canonical_uuid
      FROM _mar_sources s
      LEFT JOIN _mar_twins t ON t.layout_id = s.layout_id AND t.fp = s.fp
     GROUP BY s.uuid;

  SELECT count(*) INTO v_no_twin FROM _mar_matches WHERE twin_count = 0;
  SELECT count(*) INTO v_ambiguous
    FROM _mar_matches WHERE twin_count > 1 OR (twin_count = 1 AND NOT live_root);

  CREATE TEMP TABLE _mar_map ON COMMIT DROP AS
    SELECT m.alias_uuid, m.canonical_uuid,
           s.hold_fingerprint IS NOT NULL AND s.hold_fingerprint <> '' AND s.angle IS NOT NULL
             AND EXISTS (
               SELECT 1
                 FROM board_climbs peer
                 LEFT JOIN board_climb_aliases pa
                   ON pa.board_type = 'moonboard' AND pa.alias_uuid = peer.uuid
                WHERE peer.board_type = 'moonboard'
                  AND peer.user_id IS NULL
                  AND peer.uuid <> s.uuid
                  AND peer.layout_id = s.layout_id
                  AND peer.hold_fingerprint = s.hold_fingerprint
                  AND peer.angle = s.angle
                  AND (peer.uuid = m.canonical_uuid OR pa.canonical_uuid = m.canonical_uuid)
             ) AS merged_by_0163,
           EXISTS (
             SELECT 1 FROM board_climb_aliases inbound
              WHERE inbound.board_type = 'moonboard'
                AND inbound.canonical_uuid = m.alias_uuid
                AND inbound.alias_uuid <> m.alias_uuid
           ) AS has_inbound
      FROM _mar_matches m
      JOIN _mar_sources s ON s.uuid = m.alias_uuid
     WHERE m.twin_count = 1 AND m.live_root;

  SELECT count(*) INTO v_not_merged FROM _mar_map WHERE NOT merged_by_0163;
  SELECT count(*) INTO v_inbound FROM _mar_map WHERE merged_by_0163 AND has_inbound;
  SELECT count(*) INTO v_selected FROM _mar_map WHERE merged_by_0163 AND NOT has_inbound;

  -- One statement, one snapshot: the twin must still be a listed live root and
  -- the source must still have no inbound alias when the write happens.
  INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
  SELECT 'moonboard', m.alias_uuid, m.canonical_uuid, 'moonboard-dedup-repair'
    FROM _mar_map m
    JOIN board_climbs target
      ON target.board_type = 'moonboard' AND target.uuid = m.canonical_uuid
   WHERE m.merged_by_0163
     AND NOT m.has_inbound
     AND target.is_listed = true
     AND NOT EXISTS (
       SELECT 1 FROM board_climb_aliases ta
        WHERE ta.board_type = 'moonboard'
          AND ta.alias_uuid = m.canonical_uuid
          AND ta.canonical_uuid <> ta.alias_uuid
     )
     AND NOT EXISTS (
       SELECT 1 FROM board_climb_aliases inbound
        WHERE inbound.board_type = 'moonboard'
          AND inbound.canonical_uuid = m.alias_uuid
          AND inbound.alias_uuid <> m.alias_uuid
     )
  ON CONFLICT (board_type, alias_uuid) DO UPDATE
    SET canonical_uuid = excluded.canonical_uuid,
        source = excluded.source,
        last_seen_at = now()
  WHERE board_climb_aliases.canonical_uuid = board_climb_aliases.alias_uuid;

  GET DIAGNOSTICS v_repaired = ROW_COUNT;

  RAISE NOTICE 'MoonBoard dedup alias repair: % repaired; left untouched: % changed before the write, % without a listed twin, % ambiguous, % outside a 0163 group, % with an inbound alias',
    v_repaired, v_selected - v_repaired, v_no_twin, v_ambiguous, v_not_merged, v_inbound;
END $$;
