-- Custom SQL migration file, put your code below! --
--
-- Note the MoonBoard method variant on a tick the climber already logged.
--
-- The MoonBoard logbook import keeps a tick logged on a method variant ("No
-- kickboard") on its twin's climb and adds one line to the tick's comment, so
-- the climber can still see which version they logged. A new tick gets the
-- line when it is inserted. A tick the climber logged in Boardsesh, which the
-- import claims or links, needs the line appended to their own comment.
--
-- The import worker runs as a restricted login with no SELECT on
-- boardsesh_ticks.comment and must not get one: comments are the climber's
-- words. A column UPDATE grant alone is not enough to append, because
-- PostgreSQL needs SELECT on every column an UPDATE's expressions read, and
-- `comment = comment || ...` reads it. UPDATE (comment) without SELECT would
-- only allow overwriting the comment blind, which is worse. So the append
-- lives here, SECURITY DEFINER, and does exactly one thing for one tick.
--
-- What a caller controls: which tick (uuid and owner, both must match, and it
-- must be a moonboard tick) and which method, from a closed list. The text is
-- built here; a caller cannot write any other words. The function returns
-- whether it changed the comment and nothing else, so it reveals no comment
-- text.
--
-- The rules match withVariantNote in packages/db/src/moonboard/logbook-variants.ts:
--   * an empty comment becomes the note; otherwise the note goes on a new line
--     after the climber's text, which is never replaced;
--   * a comment that already holds the note is left alone, so a rerun adds
--     nothing;
--   * the comment is left alone when the note would take it past 2,000
--     characters, the app's edit limit. Characters are counted as the app
--     counts them (JavaScript string length, UTF-16 code units): a character
--     outside the Basic Multilingual Plane, such as an emoji, counts as two.
--
-- Nobody may execute it until granted. The import's database login is
-- provisioned outside the migrations, so the operator grants it EXECUTE
-- (docs/backend/moonboard-migration.md, "Database login"). Every name is
-- schema-qualified and search_path is pinned to pg_catalog then pg_temp, so no
-- object a caller creates can stand in for a table or function used here.

CREATE FUNCTION public.moonboard_note_variant_tick(tick_uuid text, tick_user_id text, variant_method text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $note_variant_tick$
DECLARE
  variant_label text;
  variant_note text;
BEGIN
  variant_label := CASE variant_method
    WHEN 'method_no_kickboard' THEN 'No kickboard'
    WHEN 'method_footless' THEN 'Footless'
    WHEN 'method_footless_kickboard' THEN 'Footless + kickboard'
  END;
  IF variant_label IS NULL THEN
    RETURN false;
  END IF;
  variant_note := 'Logged on MoonBoard as the ' || variant_label || ' version';
  UPDATE public.boardsesh_ticks tick
     SET comment = CASE WHEN coalesce(tick.comment, '') = '' THEN variant_note
                        ELSE tick.comment || E'\n' || variant_note END
   WHERE tick.uuid = tick_uuid
     AND tick.user_id = tick_user_id
     AND tick.board_type = 'moonboard'
     AND strpos(coalesce(tick.comment, ''), variant_note) = 0
     AND (CASE WHEN coalesce(tick.comment, '') = '' THEN 0
               ELSE char_length(tick.comment)
                 + char_length(regexp_replace(tick.comment, '[^\U00010000-\U0010FFFF]', '', 'g'))
                 + 1 END)
       + char_length(variant_note) <= 2000;
  RETURN FOUND;
END
$note_variant_tick$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.moonboard_note_variant_tick(text, text, text) FROM PUBLIC;
