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
-- Repair, per unlisted MoonBoard catalogue row whose alias is missing or points
-- at itself:
--   * Find the listed catalogue rows on the same layout with the same live hold
--     signature (the definition 0193 and 0223 use, computed from
--     board_climb_holds because board_climbs.hold_fingerprint is sparse).
--   * Exactly one, and it is a live root (not redirected, not a draft,
--     single-frame): point the alias at it.
--   * None, several, or one that is not a live root: leave the row alone.
--
-- Only self-aliases are overwritten. The upsert re-checks
-- canonical_uuid = alias_uuid at write time, so a real redirect, including one
-- written by a concurrent import, is never replaced. Nothing is deleted, no
-- climb row, stats row or tick moves, and listing is unchanged.
--
-- Idempotent without a guard row: a repaired row no longer has a self-alias,
-- so a second run selects nothing. A later run can still repair a row whose
-- twin only became unambiguous afterwards.
--
-- Size and locks: one upsert keyed on the board_climb_aliases primary key,
-- touching only the rows selected here (well under a thousand when verified
-- against a read-only copy). It takes ROW EXCLUSIVE on the table and row
-- locks on those rows, with no DDL and no index build, so the large-table
-- CONCURRENTLY guidance does not apply. The signature scan reads board_climb_holds for
-- MoonBoard without blocking writers. The deferred alias triggers (logbook and
-- partner-session change logs) fan out only to ticks and workouts on the
-- repaired uuids.
--
-- After this deploys, re-run the MoonBoard catalogue import so the skipped
-- problems get their id-based aliases (docs/data/moonboard-catalog-import.md).

DO $$
DECLARE
  v_repaired bigint;
  v_no_twin bigint;
  v_ambiguous bigint;
BEGIN
  CREATE TEMP TABLE _mar_fingerprints ON COMMIT DROP AS
    SELECT climb_uuid,
           string_agg(hold_id::text || ':' || hold_state, ',' ORDER BY hold_id) AS fp
      FROM board_climb_holds
     WHERE board_type = 'moonboard'
     GROUP BY climb_uuid;

  -- Unlisted catalogue rows that still resolve to themselves.
  CREATE TEMP TABLE _mar_sources ON COMMIT DROP AS
    SELECT bc.uuid, bc.layout_id, f.fp
      FROM board_climbs bc
      JOIN _mar_fingerprints f ON f.climb_uuid = bc.uuid
      LEFT JOIN board_climb_aliases a
        ON a.board_type = 'moonboard' AND a.alias_uuid = bc.uuid
     WHERE bc.board_type = 'moonboard'
       AND bc.user_id IS NULL
       AND bc.is_listed = false
       AND (a.alias_uuid IS NULL OR a.canonical_uuid = a.alias_uuid);

  -- Every listed catalogue row counts toward ambiguity, live root or not, so a
  -- redirected or draft listed twin makes the match ambiguous instead of
  -- silently leaving one candidate.
  CREATE TEMP TABLE _mar_twins ON COMMIT DROP AS
    SELECT bc.uuid, bc.layout_id, f.fp,
           (a.alias_uuid IS NULL OR a.canonical_uuid = a.alias_uuid)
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

  CREATE TEMP TABLE _mar_map ON COMMIT DROP AS
    SELECT alias_uuid, canonical_uuid
      FROM _mar_matches
     WHERE twin_count = 1 AND live_root;

  SELECT count(*) INTO v_no_twin FROM _mar_matches WHERE twin_count = 0;
  SELECT count(*) INTO v_ambiguous
    FROM _mar_matches WHERE twin_count > 1 OR (twin_count = 1 AND NOT live_root);

  INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
  SELECT 'moonboard', alias_uuid, canonical_uuid, 'moonboard-dedup-repair' FROM _mar_map
  ON CONFLICT (board_type, alias_uuid) DO UPDATE
    SET canonical_uuid = excluded.canonical_uuid,
        source = excluded.source,
        last_seen_at = now()
  WHERE board_climb_aliases.canonical_uuid = board_climb_aliases.alias_uuid;

  GET DIAGNOSTICS v_repaired = ROW_COUNT;

  RAISE NOTICE 'MoonBoard dedup alias repair: % repaired, % without a listed twin, % ambiguous (left untouched)',
    v_repaired, v_no_twin, v_ambiguous;
END $$;
