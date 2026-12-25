-- Triggers that tell the contribution points worker (#8409) about the two
-- writes it reads that never reach logbook_changes. Design:
-- science-alignment.md 6.3 and 6.4, docs/product/contribution-points.md.
--
-- 1. A strength bonus is priced from the climb-angle's grade as it is now, so
--    a change to board_climb_grades (local_grade, confidence) or to a MoonBoard
--    board_climb_stats.benchmark_difficulty can move it. The trigger writes
--    grade:<board>:<climb>:<angle> only when the bonus or its source changes.
--    The worker turns the key into the week of every first send there, and a
--    key at a climb-angle nobody has sent replans nothing.
-- 2. A climb's canonical climb is resolved through board_climb_aliases, up to
--    20 hops. 0298 re-logs the ticks on the alias row's own climb, but not the
--    ticks one hop further up. The trigger writes canon:<board>:<climb> for
--    the alias climb and for the resolved canonical climb, before and after;
--    the worker re-syncs every tick stored on, or resolving to, each one.
--
-- LOCKS ON EXISTING TABLES. Three, all SHARE ROW EXCLUSIVE, taken by CREATE
-- TRIGGER: board_climb_grades, board_climb_stats and board_climb_aliases. That
-- mode blocks writers and leaves readers alone, until the migrator commits.
-- board_climb_stats is written by every tick save's stats recompute, so the
-- locks are taken up front in one retry-protected step with a 1 s timeout, as
-- in 0298: a blocked attempt stalls those writes for at most 1 s before it
-- backs off. No index is built and no row is rewritten.
DO $contribution_locks$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '1s';
      LOCK TABLE "board_climb_aliases", "board_climb_grades", "board_climb_stats" IN SHARE ROW EXCLUSIVE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 60 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $contribution_locks$;
--> statement-breakpoint

-- SECURITY DEFINER for the reason 0298 gives: the deploy commits this DDL
-- before reconcileMigrationRuntimeAcl grants anything on contribution_dirty,
-- and the writers of these tables (the backend, the Aurora and Kilter syncs,
-- the grade jobs) run as roles that may not read the facts. Every relation is
-- schema-qualified and the search_path is pinned (0210, 0270). No EXCEPTION
-- block, so no subtransaction per row.
--
-- The grade rule mirrors strengthGradeFor in @boardsesh/contribution-points:
-- a confirmed or provisional crowd grade, else on MoonBoard a real, positive
-- catalogue benchmark; NaN and infinities are no grade (D11), so round() never
-- meets one. The V number comes from board_difficulty_grades at the rounded
-- difficulty (round() on a double rounds half to even, as the package does),
-- and the bonus is least(5, greatest(0, floor(V / 2))). A side whose row does
-- not exist (the OLD side of an INSERT, the NEW side of a DELETE) reads its
-- own table's columns as null and the other table as it is.
--
-- Deferred to commit, so the other table is read as the writing transaction
-- leaves it. The grade jobs write only rows whose values changed
-- (grade-estimate-upsert.ts), so the queue of deferred events stays small.
--
-- There is no "has a send" filter. The worker writes a send's fact and reads
-- its grade in one transaction, and a grade committing between the two could
-- not see the uncommitted fact, so a filter on the facts would drop the key
-- and leave the bonus priced at the old grade. The signature check bounds the
-- keys to strength-bonus moves (floor(V/2)), and the worker drops a key with
-- no send behind it after two indexed reads.
CREATE OR REPLACE FUNCTION public.log_contribution_grade_change() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $contribution_grade_change$
DECLARE
  side_index integer;
  row_present boolean;
  side_board text;
  side_climb text;
  side_angle integer;
  side_local_grade double precision;
  side_confidence text;
  side_benchmark double precision;
  trusted_difficulty double precision;
  trusted_source text;
  v_grade numeric;
  side_boards text[] := ARRAY[NULL, NULL]::text[];
  side_climbs text[] := ARRAY[NULL, NULL]::text[];
  side_angles integer[] := ARRAY[NULL, NULL]::integer[];
  side_signatures text[] := ARRAY[NULL, NULL]::text[];
  same_key boolean;
BEGIN
  FOR side_index IN 1..2 LOOP
    row_present := (side_index = 1 AND TG_OP <> 'INSERT') OR (side_index = 2 AND TG_OP <> 'DELETE');
    -- The key: this side's row, or the other side's when this side has none.
    IF (side_index = 1 AND TG_OP <> 'INSERT') OR (side_index = 2 AND TG_OP = 'DELETE') THEN
      side_board := OLD.board_type;
      side_climb := OLD.climb_uuid;
      side_angle := OLD.angle;
    ELSE
      side_board := NEW.board_type;
      side_climb := NEW.climb_uuid;
      side_angle := NEW.angle;
    END IF;

    side_local_grade := NULL;
    side_confidence := NULL;
    side_benchmark := NULL;
    IF TG_TABLE_NAME = 'board_climb_grades' THEN
      IF row_present AND side_index = 1 THEN
        side_local_grade := OLD.local_grade;
        side_confidence := OLD.confidence;
      ELSIF row_present THEN
        side_local_grade := NEW.local_grade;
        side_confidence := NEW.confidence;
      END IF;
      IF side_board = 'moonboard' THEN
        SELECT stats.benchmark_difficulty INTO side_benchmark
          FROM public.board_climb_stats AS stats
         WHERE stats.board_type = side_board AND stats.climb_uuid = side_climb AND stats.angle = side_angle;
      END IF;
    ELSE
      IF row_present AND side_index = 1 THEN
        side_benchmark := OLD.benchmark_difficulty;
      ELSIF row_present THEN
        side_benchmark := NEW.benchmark_difficulty;
      END IF;
      SELECT grades.local_grade, grades.confidence INTO side_local_grade, side_confidence
        FROM public.board_climb_grades AS grades
       WHERE grades.board_type = side_board AND grades.climb_uuid = side_climb AND grades.angle = side_angle;
    END IF;

    trusted_difficulty := NULL;
    trusted_source := 'none';
    IF side_confidence IN ('confirmed', 'provisional') THEN
      IF side_local_grade IS NOT NULL AND side_local_grade NOT IN ('NaN', 'Infinity', '-Infinity') THEN
        trusted_difficulty := side_local_grade;
        trusted_source := 'crowd';
      END IF;
    ELSIF side_board = 'moonboard' AND side_benchmark IS NOT NULL
      AND side_benchmark NOT IN ('NaN', 'Infinity', '-Infinity') AND side_benchmark > 0 THEN
      trusted_difficulty := side_benchmark;
      trusted_source := 'catalogue';
    END IF;

    v_grade := NULL;
    IF trusted_difficulty IS NOT NULL THEN
      SELECT substring(difficulty_grades.boulder_name FROM '/V([0-9]+)')::numeric INTO v_grade
        FROM public.board_difficulty_grades AS difficulty_grades
       WHERE difficulty_grades.board_type = side_board
         AND difficulty_grades.difficulty = round(trusted_difficulty);
    END IF;

    side_boards[side_index] := side_board;
    side_climbs[side_index] := side_climb;
    side_angles[side_index] := side_angle;
    side_signatures[side_index] := CASE
      WHEN v_grade IS NULL THEN 'none:0'
      ELSE trusted_source || ':' || least(5, greatest(0, floor(v_grade / 2)))::text
    END;
  END LOOP;

  same_key := side_boards[1] = side_boards[2] AND side_climbs[1] = side_climbs[2] AND side_angles[1] = side_angles[2];
  IF same_key AND side_signatures[1] = side_signatures[2] THEN
    RETURN NULL;
  END IF;

  FOR side_index IN 1..2 LOOP
    CONTINUE WHEN same_key AND side_index = 1;
    INSERT INTO public.contribution_dirty (group_key, reason)
    VALUES (
      'grade:' || side_boards[side_index] || ':' || side_climbs[side_index] || ':' || side_angles[side_index]::text,
      'grade'
    )
    ON CONFLICT (group_key) DO UPDATE
      SET seq = nextval(pg_get_serial_sequence('public.contribution_dirty', 'seq')), reason = EXCLUDED.reason;
  END LOOP;

  RETURN NULL;
END;
$contribution_grade_change$;
--> statement-breakpoint

-- The backend test schema drops these triggers before it applies this file, so
-- a re-applied test schema cannot trip over the CREATEs. Plain CREATE here,
-- because DROP TRIGGER IF EXISTS would take ACCESS EXCLUSIVE in production.
CREATE CONSTRAINT TRIGGER trg_board_climb_grades_contribution_insert
  AFTER INSERT ON "board_climb_grades"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_grades_contribution_update
  AFTER UPDATE ON "board_climb_grades"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    OLD.local_grade IS DISTINCT FROM NEW.local_grade
    OR OLD.confidence IS DISTINCT FROM NEW.confidence
    OR OLD.board_type IS DISTINCT FROM NEW.board_type
    OR OLD.climb_uuid IS DISTINCT FROM NEW.climb_uuid
    OR OLD.angle IS DISTINCT FROM NEW.angle
  )
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_grades_contribution_delete
  AFTER DELETE ON "board_climb_grades"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

-- Only MoonBoard reads the catalogue benchmark, and only a benchmark change
-- moves it. The WHEN clauses run in the executor with no function call, so the
-- stats recompute every tick save runs pays a column comparison and queues
-- nothing. NaN IS DISTINCT FROM NaN is false in Postgres, so a NaN rewrite is
-- no change either.
CREATE CONSTRAINT TRIGGER trg_board_climb_stats_contribution_insert
  AFTER INSERT ON "board_climb_stats"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.board_type = 'moonboard' AND NEW.benchmark_difficulty IS NOT NULL)
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_stats_contribution_update
  AFTER UPDATE ON "board_climb_stats"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    (OLD.board_type = 'moonboard' OR NEW.board_type = 'moonboard')
    AND (
      OLD.benchmark_difficulty IS DISTINCT FROM NEW.benchmark_difficulty
      OR OLD.board_type IS DISTINCT FROM NEW.board_type
      OR OLD.climb_uuid IS DISTINCT FROM NEW.climb_uuid
      OR OLD.angle IS DISTINCT FROM NEW.angle
    )
  )
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_stats_contribution_delete
  AFTER DELETE ON "board_climb_stats"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.board_type = 'moonboard' AND OLD.benchmark_difficulty IS NOT NULL)
  EXECUTE FUNCTION public.log_contribution_grade_change();
--> statement-breakpoint

-- The canonical climb is resolved the way canonical-climb.ts resolves it
-- (users.sql:4-19): follow alias_uuid -> canonical_uuid on the same board,
-- ignore self-aliases, stop at a cycle or after 20 hops and keep the start.
-- Each side names its alias climb (the facts stored with it as their
-- canonical climb, when it was one) and the climb its canonical_uuid resolves
-- to at commit (the facts stored there, and every tick on its members now).
-- Deferred to commit for the reason 0298's alias trigger is: the Kilter
-- catalogue sync writes aliases inside a long transaction.
CREATE OR REPLACE FUNCTION public.log_contribution_alias_change() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $contribution_alias_change$
DECLARE
  side_index integer;
  side_board text;
  side_alias text;
  side_canonical text;
  resolved_canonical text;
BEGIN
  FOR side_index IN 1..2 LOOP
    CONTINUE WHEN (side_index = 1 AND TG_OP = 'INSERT') OR (side_index = 2 AND TG_OP = 'DELETE');
    IF side_index = 1 THEN
      side_board := OLD.board_type;
      side_alias := OLD.alias_uuid;
      side_canonical := OLD.canonical_uuid;
    ELSE
      side_board := NEW.board_type;
      side_alias := NEW.alias_uuid;
      side_canonical := NEW.canonical_uuid;
    END IF;
    CONTINUE WHEN side_alias = side_canonical;

    resolved_canonical := COALESCE((
      WITH RECURSIVE alias_path(uuid, visited, cycle, depth) AS (
        SELECT first_hop.canonical_uuid, ARRAY[first_hop.alias_uuid, first_hop.canonical_uuid], false, 1
          FROM public.board_climb_aliases AS first_hop
         WHERE first_hop.board_type = side_board AND first_hop.alias_uuid = side_canonical
           AND first_hop.alias_uuid <> first_hop.canonical_uuid
        UNION ALL
        SELECT next_hop.canonical_uuid, alias_path.visited || next_hop.canonical_uuid,
               next_hop.canonical_uuid = ANY(alias_path.visited), alias_path.depth + 1
          FROM alias_path
          JOIN public.board_climb_aliases AS next_hop
            ON next_hop.board_type = side_board AND next_hop.alias_uuid = alias_path.uuid
         WHERE NOT alias_path.cycle AND alias_path.depth < 20
           AND next_hop.alias_uuid <> next_hop.canonical_uuid
      )
      SELECT alias_path.uuid FROM alias_path
       WHERE NOT alias_path.cycle
         AND NOT EXISTS (
           SELECT 1 FROM public.board_climb_aliases AS further
            WHERE further.board_type = side_board AND further.alias_uuid = alias_path.uuid
              AND further.alias_uuid <> further.canonical_uuid
         )
       LIMIT 1
    ), side_canonical);

    INSERT INTO public.contribution_dirty (group_key, reason)
    SELECT DISTINCT 'canon:' || side_board || ':' || climb.uuid, 'canon'
      FROM (VALUES (side_alias), (resolved_canonical)) AS climb(uuid)
    ON CONFLICT (group_key) DO UPDATE
      SET seq = nextval(pg_get_serial_sequence('public.contribution_dirty', 'seq')), reason = EXCLUDED.reason;
  END LOOP;

  RETURN NULL;
END;
$contribution_alias_change$;
--> statement-breakpoint

-- The same guards as 0298's alias triggers: Kilter's daily self-alias upsert
-- never changes a canonical climb, so it writes nothing.
CREATE CONSTRAINT TRIGGER trg_board_climb_aliases_contribution_insert
  AFTER INSERT ON "board_climb_aliases"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.alias_uuid <> NEW.canonical_uuid)
  EXECUTE FUNCTION public.log_contribution_alias_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_aliases_contribution_update
  AFTER UPDATE ON "board_climb_aliases"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    OLD.canonical_uuid IS DISTINCT FROM NEW.canonical_uuid
    OR OLD.alias_uuid IS DISTINCT FROM NEW.alias_uuid
    OR OLD.board_type IS DISTINCT FROM NEW.board_type
  )
  EXECUTE FUNCTION public.log_contribution_alias_change();
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER trg_board_climb_aliases_contribution_delete
  AFTER DELETE ON "board_climb_aliases"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD.alias_uuid <> OLD.canonical_uuid)
  EXECUTE FUNCTION public.log_contribution_alias_change();
