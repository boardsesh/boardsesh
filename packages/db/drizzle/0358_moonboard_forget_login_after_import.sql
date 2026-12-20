-- Once a climber's once-off MoonBoard import is complete, Boardsesh stops
-- holding their MoonBoard login. A complete job is never requested again
-- (requestMoonBoardMigration returns the finished job), so the stored
-- credential has no further use.
--
-- The import worker marks the job complete through a restricted login that has
-- no DELETE on aurora_credentials and must not get one. So the cleanup lives
-- in the database and runs in the transaction that completes the job, whoever
-- writes it. The function is SECURITY DEFINER for that reason.
--
-- Deleted: the climber's moonboard row in aurora_credentials, and only while
--   1. their moonboard mapping still names the job's account. A climber who
--      has since linked a different MoonBoard account keeps that credential.
--   2. the credential is the generation the job was requested with,
--      md5(encrypted_username || ':' || encrypted_password || ':' || linked_at::text),
--      the value requests.ts stores in credential_version. Every link rotates
--      linked_at, so a login saved after the request is kept.
-- Kept: the mapping (the link), the job (the import record) and every receipt.
-- Status then reads { linked: false, import: { status: 'complete', ... } }.
--
-- linked_at is a timestamp without time zone, so its text form depends on
-- DateStyle alone. The function pins ISO, the server default the backend
-- computes the generation under, so a caller's DateStyle cannot hide a match.
--
-- Locks: the mapping row FOR SHARE, then the credential row, the order
-- admission takes them in. The import worker already holds both rows FOR SHARE,
-- in that order, before it updates the job, so its completion cannot deadlock
-- with a link, cancel or request. Only a writer that completes a job without
-- taking those locks first, such as manual SQL, can; Postgres then aborts one
-- side and either outcome is consistent.
--
-- One window while this migration runs: an admission call for a climber whose
-- import is already complete can deadlock with the backfill below, which
-- deletes that climber's credential while creating the trigger holds writes to
-- moonboard_import_jobs. If Postgres aborts the migration, rerun it.

CREATE FUNCTION public.moonboard_forget_login_after_import() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog SET datestyle = 'ISO, MDY'
AS $forget_login$
DECLARE
  mapped_linked_at public.user_board_mappings.linked_at%TYPE;
BEGIN
  SELECT mapping.linked_at INTO mapped_linked_at
  FROM public.user_board_mappings mapping
  WHERE mapping.user_id = NEW.user_id AND mapping.board_type = 'moonboard'
    AND mapping.board_user_id_text = NEW.account_id
  FOR SHARE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  DELETE FROM public.aurora_credentials credential
  WHERE credential.user_id = NEW.user_id AND credential.board_type = 'moonboard'
    AND md5(credential.encrypted_username || ':' || credential.encrypted_password || ':'
      || mapped_linked_at::text) = NEW.credential_version;
  RETURN NULL;
END
$forget_login$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.moonboard_forget_login_after_import() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER moonboard_import_complete_forgets_login
  AFTER UPDATE ON public.moonboard_import_jobs
  FOR EACH ROW
  WHEN (NEW.status = 'complete' AND OLD.status IS DISTINCT FROM 'complete')
  EXECUTE FUNCTION public.moonboard_forget_login_after_import();
--> statement-breakpoint
-- Backfill, after the trigger exists: creating it locks moonboard_import_jobs
-- against writes until this migration commits, so no completion falls between
-- the two. The generation check is left out here. A complete job is final, so
-- a login still stored for a finished account is unused, whenever it was saved.
DELETE FROM public.aurora_credentials credential
USING public.user_board_mappings mapping, public.moonboard_import_jobs job
WHERE credential.board_type = 'moonboard'
  AND mapping.user_id = credential.user_id AND mapping.board_type = 'moonboard'
  AND job.user_id = mapping.user_id AND job.account_id = mapping.board_user_id_text
  AND job.status = 'complete';
