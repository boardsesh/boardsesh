DO $native_grade_totals_lock$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '1s';
      LOCK TABLE "board_climb_stats" IN ACCESS EXCLUSIVE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 60 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $native_grade_totals_lock$;
--> statement-breakpoint
ALTER TABLE "board_climb_stats" ADD COLUMN "boardsesh_difficulty_sum" double precision;--> statement-breakpoint
ALTER TABLE "board_climb_stats" ADD COLUMN "boardsesh_difficulty_count" bigint;