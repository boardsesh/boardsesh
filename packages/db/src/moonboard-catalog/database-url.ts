// postgres.js fills anything a connection string leaves out from the ambient
// PGHOST / PGDATABASE / PGUSER variables, and an empty or missing URL means
// "use those entirely". A caller that forgot to set its URL would then write to
// whatever database the shell points at. Both catalogue entry points check the
// URL with this before opening a connection.

/**
 * Returns `value` when it is a postgres connection string that names its own
 * host and database; throws otherwise. `host` may come from the `host` query
 * parameter (a Unix socket directory), the database from `dbname`.
 */
export function requireExplicitDatabaseUrl(value: unknown): string {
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
  if (parsed.hostname === '' && !parsed.searchParams.get('host')) {
    throw new Error('databaseUrl names no host; refusing to fall back to PGHOST');
  }
  if (parsed.pathname.replace(/^\//, '') === '' && !parsed.searchParams.get('dbname')) {
    throw new Error('databaseUrl names no database; refusing to fall back to PGDATABASE');
  }
  return value;
}
