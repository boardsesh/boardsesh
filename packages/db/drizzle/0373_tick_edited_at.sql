-- boardsesh_ticks.edited_at: when a tick's content last changed (0374 owns it).
--
-- The ADD COLUMN is metadata-only (nullable, no default), so the work under the
-- lock takes milliseconds. The risk is the wait: ACCESS EXCLUSIVE queues behind
-- every open transaction on this write-hot table, and every tick read and write
-- then queues behind it, with no lock_timeout in the migrator. Take the lock up
-- front with the retry 0146 and 0298 use: 1 s per attempt, back off, 60 tries.
-- The lock is held until the migrator commits the whole pending run, so keep
-- slow migrations out of the release that carries this one.
DO $tick_edited_at_lock$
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
END $tick_edited_at_lock$;
--> statement-breakpoint
ALTER TABLE "boardsesh_ticks" ADD COLUMN "edited_at" timestamp;
