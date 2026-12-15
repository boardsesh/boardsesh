-- boardsesh_ticks.edited_at (column added by 0373): when the tick's content
-- last changed, as opposed to updated_at, which is the offline-sync cursor.
--
-- Why: trg_boardsesh_ticks_set_updated_at (0146) bumps updated_at on a
-- session_id-only change, and it must keep doing so, because the offline pull
-- cursors on (updated_at, id) and phones have to see a session regroup. But the
-- Aurora and Kilter edit-clobber guards read "updated_at > *_synced_at" as "the
-- climber edited this here", so every inferred-session regroup froze a synced
-- tick against upstream corrections for good. The guards now read
-- COALESCE(edited_at, updated_at) instead.
--
-- Rules, all in one BEFORE UPDATE trigger that owns the column:
--   * Content change (any column outside 0146's bookkeeping list, session_id
--     and edited_at): edited_at = NOW(), the same instant the updated_at
--     trigger stamps, so provider writes compare exactly as they did before.
--   * session_id-only change: edited_at = COALESCE(OLD.edited_at,
--     OLD.updated_at). That pins the pre-bump time, which is what makes leaving
--     existing rows NULL (no backfill) safe.
--   * Anything else (bookkeeping columns, explicit updated_at, no-op): keep
--     OLD.edited_at. A writer cannot set edited_at by hand.
-- Inserts leave it NULL; readers fall back to updated_at, which on a fresh row
-- is the creation time the writer stamped.
--
-- Trigger order is alphabetical, so this one runs before
-- trg_boardsesh_ticks_set_updated_at. Either order gives the same result: this
-- trigger only changes edited_at when content or session_id changed, and both
-- of those already fire the updated_at trigger.
--
-- No WHEN clause: a row comparison there would break every tick UPDATE the day
-- the table gains a column type without an equality operator. 0373 already
-- holds ACCESS EXCLUSIVE on boardsesh_ticks for this migration run, so
-- CREATE OR REPLACE TRIGGER waits on nothing. search_path is pinned so a
-- pg_restore (which empties it) can still fire this trigger (#4699).
CREATE OR REPLACE FUNCTION set_boardsesh_ticks_edited_at() RETURNS TRIGGER AS $$
BEGIN
  IF (to_jsonb(OLD) - ARRAY['id','board_id','updated_at','session_id','edited_at',
        'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
        'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error'])
     IS DISTINCT FROM
     (to_jsonb(NEW) - ARRAY['id','board_id','updated_at','session_id','edited_at',
        'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
        'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error']) THEN
    NEW.edited_at = NOW();
  ELSIF OLD.session_id IS DISTINCT FROM NEW.session_id THEN
    NEW.edited_at = COALESCE(OLD.edited_at, OLD.updated_at);
  ELSE
    NEW.edited_at = OLD.edited_at;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER trg_boardsesh_ticks_set_edited_at BEFORE UPDATE ON "boardsesh_ticks"
  FOR EACH ROW
  EXECUTE FUNCTION set_boardsesh_ticks_edited_at();
