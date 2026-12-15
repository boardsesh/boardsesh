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
--     existing rows NULL (no backfill) safe for rows never wrongly bumped.
--   * Anything else (bookkeeping columns, explicit updated_at, no-op): keep
--     OLD.edited_at. A writer cannot set edited_at by hand...
--   * ...except a repair. With `SET LOCAL boardsesh.tick_edited_at_repair = 'on'`
--     the trigger leaves NEW alone, so a reviewed repair script can write
--     edited_at directly (the rows a pre-0374 regroup already froze).
-- Inserts leave it NULL; readers fall back to updated_at, which on a fresh row
-- is the creation time the writer stamped.
--
-- 0146's updated_at trigger is re-created below with edited_at added to both of
-- its ignore lists, so an edited_at-only write (the repair) does not bump
-- updated_at, re-ship the tick to every phone or write a logbook_changes row.
-- Trigger order is alphabetical, so this one runs before
-- trg_boardsesh_ticks_set_updated_at; with edited_at ignored there, the order
-- does not change either trigger's result.
--
-- No WHEN clause: a row comparison there would break every tick UPDATE the day
-- the table gains a column type without an equality operator. 0373 already
-- holds ACCESS EXCLUSIVE on boardsesh_ticks for this migration run, so neither
-- CREATE OR REPLACE TRIGGER waits on anything. search_path is pinned so a
-- pg_restore (which empties it) can still fire this trigger (#4699).
CREATE OR REPLACE FUNCTION set_boardsesh_ticks_edited_at() RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('boardsesh.tick_edited_at_repair', true) = 'on' THEN
    RETURN NEW;
  END IF;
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
--> statement-breakpoint
-- 0146's trigger, unchanged except for 'edited_at' in both ignore lists.
CREATE OR REPLACE TRIGGER trg_boardsesh_ticks_set_updated_at BEFORE UPDATE ON "boardsesh_ticks"
  FOR EACH ROW
  WHEN ((to_jsonb(OLD) - ARRAY['id','board_id','updated_at','edited_at',
          'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
          'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error'])
        IS DISTINCT FROM
        (to_jsonb(NEW) - ARRAY['id','board_id','updated_at','edited_at',
          'aurora_type','aurora_id','aurora_synced_at','aurora_sync_error',
          'kilter_type','kilter_id','kilter_synced_at','kilter_sync_error']))
  EXECUTE FUNCTION set_updated_at();
