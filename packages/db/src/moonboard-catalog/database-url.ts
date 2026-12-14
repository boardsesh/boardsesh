// postgres.js fills anything a connection string leaves out from the ambient
// PGHOST / PGPORT / PGDATABASE variables, and an empty or missing URL means
// "use those entirely". A caller that forgot to set its URL, or left out a
// part, would then write to whatever database the shell points at. Both
// catalogue entry points resolve the target with this before connecting.

export type ExplicitDatabaseTarget = {
  databaseUrl: string;
  /** The URL's port, or 5432. Pass it to postgres.js so PGPORT never applies. */
  port: number;
};

const DEFAULT_PORT = 5432;

/**
 * Accepts only a postgres:// or postgresql:// URL that names its host and
 * database in the URL itself, and pins the port; throws otherwise. Query-string
 * forms (`?host=`, `?dbname=`) are refused: postgres.js does not read them as
 * the target, so they would fall back to the PG* variables too.
 */
export function resolveExplicitDatabaseTarget(value: unknown): ExplicitDatabaseTarget {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('databaseUrl is missing or blank; refusing to fall back to the PG* environment variables');
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('databaseUrl is not a valid postgres:// connection string');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`databaseUrl must use postgres:// or postgresql://, got ${parsed.protocol}`);
  }
  if (parsed.hostname === '') {
    throw new Error('databaseUrl names no host; refusing to fall back to PGHOST');
  }
  if (parsed.pathname.replace(/^\//, '') === '') {
    throw new Error('databaseUrl names no database; refusing to fall back to PGDATABASE');
  }
  return { databaseUrl: value, port: parsed.port === '' ? DEFAULT_PORT : Number(parsed.port) };
}
