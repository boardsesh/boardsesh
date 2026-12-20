-- The https origins of an OAuth client's redirect URIs ("https://host[:port]"),
-- and a GIN index over them, so the partner CORS check can ask "does any live
-- app own this origin?" with one indexed lookup when its cached snapshot is
-- full (backend auth/partner/registered-origins.ts). Each origin is written the
-- way a browser's Origin header writes it, as the snapshot reads it too: lower
-- case, and without the default port 443. Registration already stores URIs as
-- a URL parser prints them; this also covers a row stored before that rule.
-- IMMUTABLE: it reads nothing but its argument, which an index expression
-- needs, and its search_path is pinned so no other schema's function or
-- operator can stand in for the built-in ones it calls.
CREATE OR REPLACE FUNCTION public.partner_https_redirect_origins(redirect_uris text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $partner_https_redirect_origins$
  SELECT coalesce(array_agg(DISTINCT origin ORDER BY origin), '{}'::text[])
  FROM (
    SELECT regexp_replace(substring(lower(uri) FROM '^https://[^/?#]+'), ':443$', '') AS origin
    FROM unnest(redirect_uris) AS uri
  ) AS origins
  WHERE origin IS NOT NULL
$partner_https_redirect_origins$;
--> statement-breakpoint
-- ONE LOCK ON AN EXISTING TABLE: CREATE INDEX takes SHARE on oauth_client until
-- the migrator commits, which holds back app registrations and edits (reads go
-- on). The table holds a few rows, so the build itself takes milliseconds. The
-- lock is taken up front in one retry-protected step with a 3 s attempt, the
-- guard the partner tables use, so a blocked attempt stalls writers for at most
-- 3 s before it backs off.
DO $partner_redirect_origin_index_lock$
DECLARE
  attempts integer := 0;
BEGIN
  LOOP
    attempts := attempts + 1;
    BEGIN
      SET LOCAL lock_timeout = '3s';
      LOCK TABLE "oauth_client" IN SHARE MODE;
      SET LOCAL lock_timeout = '0';
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      IF attempts >= 40 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(1);
    END;
  END LOOP;
END $partner_redirect_origin_index_lock$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_client_https_redirect_origins_idx"
  ON "oauth_client" USING gin (public.partner_https_redirect_origins("redirect_uris"));
