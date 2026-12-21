import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAliases } from '../schema/boards/unified';

// Match the type aurora-sync uses for its sync helpers. Any drizzle-orm
// PostgresJsDatabase (script + kilter-sync) and the PgTransaction handle
// (backend resolvers running inside db.transaction) satisfy this — they
// share the full PgDatabase surface, so we get real type checking on the
// query chain instead of the stub-friendly `(...args: unknown[]) => …`
// shape this file used to carry.
type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// A legacy MoonBoard angle can redirect through another retired problem.
// Start with the indexed direct match, so no extra lookup runs for misses,
// self-aliases or other boards. UNION terminates cycles, which have no root.
// Like terminalCanonicalUuid in moonboard/identity, accept a self-alias.
export function climbAliasTarget(board: SQL, alias: SQL, target: SQL) {
  return sql<string | null>`CASE WHEN ${board} = 'moonboard' AND ${alias} <> ${target} THEN (
    WITH RECURSIVE path(uuid) AS (
      SELECT ${target}
      UNION
      SELECT next_id.canonical_uuid FROM path p
      JOIN board_climb_aliases next_id ON next_id.board_type = 'moonboard' AND next_id.alias_uuid = p.uuid
      WHERE next_id.canonical_uuid <> p.uuid
    )
    SELECT p.uuid FROM path p WHERE NOT EXISTS (
      SELECT 1 FROM board_climb_aliases next_id
      WHERE next_id.board_type = 'moonboard' AND next_id.alias_uuid = p.uuid AND next_id.canonical_uuid <> p.uuid
    )
  ) ELSE ${target} END`;
}

export const resolvedAliasUuid = climbAliasTarget(
  sql`${boardClimbAliases.boardType}`,
  sql`${boardClimbAliases.aliasUuid}`,
  sql`${boardClimbAliases.canonicalUuid}`,
);

// Resolves a (possibly duplicate) climb UUID to its canonical UUID. Hit path
// is a primary-key lookup on (board_type, alias_uuid). Misses return the
// input UUID unchanged so callers can treat unknown climbs as
// self-canonical — kilter-sync inserts a self-alias on every canonical
// insert, so a long-lived miss usually means the climb predates the alias
// backfill or arrived from a non-Kilter source.
//
// Pass the optional `cache` to short-circuit repeated lookups inside a
// single sync cycle (the catalog sync calls this once per incoming row).
//
// Failure mode: a DB error during the underlying SELECT is propagated to
// the caller verbatim. We intentionally do not swallow-and-fallback to the
// input UUID because a silent fallback could mask a real connectivity
// problem and let a wave of tick writes land on duplicate-UUID rows.
export async function resolveCanonicalClimbUuid(
  db: DrizzleDb,
  boardType: string,
  uuid: string,
  cache?: Map<string, string>,
): Promise<string> {
  const target = await findCanonicalClimbUuid(db, boardType, uuid, cache);
  if (target === null) {
    throw new Error('MoonBoard climb alias chain does not end');
  }
  return target;
}

// A cyclic catalogue has no valid opinion key. Allow historical tick
// reconciliation to skip that vote without hiding a real database error.
export async function findCanonicalClimbUuid(
  db: DrizzleDb,
  boardType: string,
  uuid: string,
  cache?: Map<string, string>,
): Promise<string | null> {
  const cacheKey = `${boardType}:${uuid}`;
  const cached = cache?.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const rows = await db
    .select({ canonicalUuid: boardType === 'moonboard' ? resolvedAliasUuid : boardClimbAliases.canonicalUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, boardType), eq(boardClimbAliases.aliasUuid, uuid)))
    .limit(1);

  if (rows[0]?.canonicalUuid === null) {
    return null;
  }
  const canonical = rows[0]?.canonicalUuid ?? uuid;
  cache?.set(cacheKey, canonical);
  return canonical;
}
