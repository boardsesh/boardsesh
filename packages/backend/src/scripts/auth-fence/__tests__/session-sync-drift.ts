import type postgres from 'postgres';
import { quoteIdentifier } from '@boardsesh/db/auth-web-acl';

type DriftCase = readonly [apply: string, restore: string, expectedCode: string];

/** Capture the installed function and owner before any scenario changes them. */
export async function sessionSyncDriftCases(owner: postgres.Sql): Promise<readonly DriftCase[]> {
  const [original] = await owner<{ definition: string; owner: string }[]>`SELECT pg_get_functiondef(oid) AS definition,
      pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid='public.log_partner_session_from_workout()'::regprocedure`;
  return [
    [
      "CREATE OR REPLACE FUNCTION public.log_partner_session_from_workout() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_catalog AS 'BEGIN RETURN NULL; END'",
      original.definition,
      'CREDENTIAL_WRITER_UNREVIEWED_PARTNER_REVOKE',
    ],
    [
      'ALTER FUNCTION public.log_partner_session_from_workout() SET search_path=pg_catalog',
      original.definition,
      'CREDENTIAL_WRITER_UNREVIEWED_PARTNER_REVOKE',
    ],
    [
      'ALTER FUNCTION public.log_partner_session_from_workout() OWNER TO boardsesh_sync_cutoff_owner',
      `ALTER FUNCTION public.log_partner_session_from_workout() OWNER TO ${quoteIdentifier(original.owner)}`,
      'CREDENTIAL_WRITER_UNREVIEWED_PARTNER_REVOKE',
    ],
    [
      'ALTER TABLE public.app_workouts DISABLE TRIGGER trg_partner_session_app_workout',
      'ALTER TABLE public.app_workouts ENABLE TRIGGER trg_partner_session_app_workout',
      'CREDENTIAL_WRITER_UNREVIEWED_TRIGGER_PATH',
    ],
    [
      'ALTER TABLE public.board_sessions ENABLE ROW LEVEL SECURITY',
      'ALTER TABLE public.board_sessions DISABLE ROW LEVEL SECURITY',
      'CREDENTIAL_WRITER_UNREVIEWED_SHAPE_PATH',
    ],
    [
      'ALTER TABLE public.logbook_session_changes ENABLE ROW LEVEL SECURITY',
      'ALTER TABLE public.logbook_session_changes DISABLE ROW LEVEL SECURITY',
      'CREDENTIAL_WRITER_UNREVIEWED_SHAPE_PATH',
    ],
    [
      'ALTER TABLE public.logbook_session_changes ALTER COLUMN created_at SET DEFAULT clock_timestamp()',
      'ALTER TABLE public.logbook_session_changes ALTER COLUMN created_at SET DEFAULT now()',
      'CREDENTIAL_WRITER_UNREVIEWED_RELATION_SHAPE',
    ],
    [
      "ALTER TABLE public.logbook_session_changes ADD CONSTRAINT credential_session_check CHECK (current_setting('session_replication_role')='origin')",
      'ALTER TABLE public.logbook_session_changes DROP CONSTRAINT credential_session_check',
      'CREDENTIAL_WRITER_UNREVIEWED_RELATION_SHAPE',
    ],
    [
      'CREATE TRIGGER credential_session_sink_probe BEFORE INSERT ON public.logbook_session_changes FOR EACH ROW EXECUTE FUNCTION public.log_partner_session_from_workout()',
      'DROP TRIGGER credential_session_sink_probe ON public.logbook_session_changes',
      'CREDENTIAL_WRITER_UNREVIEWED_TRIGGER_PATH',
    ],
    [
      "CREATE FUNCTION public.credential_session_index_probe(text) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT $1'; CREATE INDEX credential_session_index_probe ON public.board_sessions(public.credential_session_index_probe(id))",
      'DROP INDEX public.credential_session_index_probe; DROP FUNCTION public.credential_session_index_probe(text)',
      'CREDENTIAL_WRITER_UNREVIEWED_EXPRESSION_PATH',
    ],
    [
      'ALTER SEQUENCE public.logbook_changes_seq_seq CACHE 2',
      'ALTER SEQUENCE public.logbook_changes_seq_seq CACHE 1',
      'CREDENTIAL_WRITER_UNREVIEWED_SESSION_SYNC_SEQUENCE',
    ],
    [
      'GRANT SELECT ON public.board_sessions TO boardsesh_identity_writer',
      'REVOKE SELECT ON public.board_sessions FROM boardsesh_identity_writer',
      'CREDENTIAL_WRITER_EXCESS_RELATION_GRANT',
    ],
    [
      'GRANT INSERT ON public.logbook_session_changes TO boardsesh_identity_writer',
      'REVOKE INSERT ON public.logbook_session_changes FROM boardsesh_identity_writer',
      'CREDENTIAL_WRITER_EXCESS_RELATION_GRANT',
    ],
    [
      'GRANT USAGE ON SEQUENCE public.logbook_changes_seq_seq TO boardsesh_identity_writer',
      'REVOKE USAGE ON SEQUENCE public.logbook_changes_seq_seq FROM boardsesh_identity_writer',
      'CREDENTIAL_WRITER_UNREVIEWED_SEQUENCE_PATH',
    ],
  ];
}
