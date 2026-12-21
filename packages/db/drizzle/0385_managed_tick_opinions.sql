-- On the live tick table, bound lock waits before adding the constant default.
-- Reuse 0373's one-second attempts and backoff so tick saves can proceed between retries.
DO $tick_opinion_managed_lock$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '1s';
      LOCK TABLE "boardsesh_ticks" IN ACCESS EXCLUSIVE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 60 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $tick_opinion_managed_lock$;
--> statement-breakpoint
ALTER TABLE "boardsesh_ticks" ADD COLUMN "opinion_managed" boolean DEFAULT false NOT NULL;
