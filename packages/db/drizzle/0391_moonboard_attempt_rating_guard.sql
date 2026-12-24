-- The pinned companion (c2adcedf07) records attempt stars with the
-- source day at noon UTC. On conflict it only sets rating, created_at
-- and updated_at, leaving the previous decision clock and origin behind.
-- No rewrite or privilege changes. As in 0298, bound the time that a
-- waiting CREATE TRIGGER can queue live tick saves behind it.
DO $rating_lock$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '1s';
      LOCK TABLE public.board_climb_ratings IN SHARE ROW EXCLUSIVE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 60 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $rating_lock$;
--> statement-breakpoint

CREATE FUNCTION public.guard_moonboard_attempt_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_catalog AS $guard$
DECLARE
  source_day timestamp := date_trunc('day', NEW.created_at);
  receipt_time timestamptz := transaction_timestamp();
  -- Normally compare at midnight UTC. A local day can begin up to 14
  -- hours earlier. For that day only, use its earliest possible start:
  -- after yesterday's imported votes, never ahead of a live native edit.
  decision timestamptz := CASE
    WHEN source_day > (receipt_time AT TIME ZONE 'UTC') THEN source_day - interval '14 hours'
    ELSE source_day
  END AT TIME ZONE 'UTC';
BEGIN
  -- A future companion writing its own field clocks owns that comparison.
  IF TG_OP = 'INSERT' THEN
    IF NEW.rating_updated_at IS NOT NULL OR NEW.rating IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.rating_updated_at IS DISTINCT FROM OLD.rating_updated_at THEN
    RETURN NEW;
  END IF;

  -- A raw star cannot revive a withdrawal or inherit native attribution.
  -- Compare under the row lock. A tied standalone attempt has no supplier
  -- UUID with which to displace an existing decision.
  IF TG_OP = 'UPDATE' AND (
    OLD.rating_updated_at >= decision OR
    (OLD.rating_updated_at IS NULL AND OLD.rating BETWEEN 1 AND 5
     AND OLD.created_at::time = time '12:00'
     AND date_trunc('day', OLD.created_at) <= (receipt_time AT TIME ZONE 'UTC')
     AND OLD.created_at >= NEW.created_at)
  ) THEN
    RETURN NULL;
  END IF;

  -- The writer takes the user's tick lock, records receipts, then upserts
  -- stars in that same transaction. A claim can retain a competition
  -- tick's origin. Match the accepted key and day without guessing an ID.
  IF NEW.rating IS NULL OR NEW.rating NOT BETWEEN 1 AND 5
     OR NEW.created_at::time <> time '12:00'
     OR (source_day AT TIME ZONE 'UTC') > receipt_time + interval '14 hours'
     OR NOT EXISTS (
       SELECT FROM public.moonboard_logbook_entries m
       JOIN public.boardsesh_ticks t ON t.user_id = m.user_id AND t.uuid = m.tick_uuid
       WHERE m.user_id = NEW.user_id AND m.created_at = receipt_time
         AND t.board_type = 'moonboard' AND t.origin IN ('moonboard_import','comp')
         AND t.status = 'attempt'
         AND t.climb_uuid = NEW.climb_uuid AND t.angle = NEW.angle
         AND t.climbed_at >= source_day AND t.climbed_at < source_day + interval '1 day'
     ) THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Its old ON CONFLICT WHERE skips rows created after the climb, even
    -- grade-only rows. Route just those through the original job-scoped
    -- view. The UPDATE arm above still compares the locked star clock.
    -- A handled row is omitted from the old client's INSERT RETURNING count.
    UPDATE moonboard_import.board_climb_ratings AS r
       SET rating = NEW.rating, created_at = NEW.created_at, updated_at = NEW.updated_at
     WHERE r.board_type = 'moonboard' AND r.user_id = NEW.user_id
       AND r.climb_uuid = NEW.climb_uuid AND r.angle = NEW.angle
       AND r.created_at >= NEW.created_at;
    IF FOUND THEN
      RETURN NULL;
    END IF;
  ELSE
    NEW.created_at := OLD.created_at;
  END IF;

  NEW.rating_updated_at := decision;
  NEW.rating_origin := 'moonboard_import';
  NEW.rating_tick_uuid := NULL;
  NEW.rating_kilter_id := NULL;
  NEW.updated_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $guard$;
--> statement-breakpoint

-- Development databases need neither the companion role nor its private
-- schema. A superuser implicitly has every role, so exclude it explicitly.
CREATE TRIGGER trg_guard_moonboard_attempt_rating
BEFORE INSERT OR UPDATE OF rating, created_at ON public.board_climb_ratings
FOR EACH ROW
WHEN (NEW.board_type = 'moonboard' AND current_setting('is_superuser') = 'off'
  AND pg_has_role(current_user, to_regrole('moonboard_import_worker'), 'USAGE'))
EXECUTE FUNCTION public.guard_moonboard_attempt_rating();
