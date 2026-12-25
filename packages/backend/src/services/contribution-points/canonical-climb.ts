/**
 * Alias resolution for the contribution facts (`science-alignment.md` 1.2 and
 * 6.4). Every rule and every key uses the canonical climb, resolved through
 * `board_climb_aliases` the way the science resolves it (`users.sql:4-19`):
 *
 * - follow `alias_uuid → canonical_uuid` hops on the same board, ignoring
 *   self-aliases (kilter-sync writes one for every canonical climb);
 * - stop at a cycle or after 20 hops, and then keep the climb's own uuid,
 *   because a chain that never ends has no canonical climb;
 * - a climb with no alias row is its own canonical climb.
 *
 * The facts upsert, the blocker sync and the beta reader share these builders,
 * so a tick, an import and a video on the same climb always agree. A recursive
 * walk can't be written in the query builder, so this is raw SQL.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { climbSourceId } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import type { ClimbRef } from './fact-reader';

/** The science's hop limit (`users.sql:11`). */
export const ALIAS_HOP_LIMIT = 20;

type SqlOperand = AnyPgColumn | SQL;

/**
 * The canonical climb of `(board, climb)`, as a correlated scalar subquery.
 * Pass columns of the row being resolved.
 */
export function canonicalClimbSql(board: SqlOperand, climb: SqlOperand): SQL<string> {
  return sql<string>`COALESCE((
    WITH RECURSIVE alias_path(uuid, visited, cycle, depth) AS (
      SELECT first_hop.canonical_uuid, ARRAY[first_hop.alias_uuid, first_hop.canonical_uuid], false, 1
        FROM board_climb_aliases first_hop
       WHERE first_hop.board_type = ${board} AND first_hop.alias_uuid = ${climb}
         AND first_hop.alias_uuid <> first_hop.canonical_uuid
      UNION ALL
      SELECT next_hop.canonical_uuid, alias_path.visited || next_hop.canonical_uuid,
             next_hop.canonical_uuid = ANY(alias_path.visited), alias_path.depth + 1
        FROM alias_path
        JOIN board_climb_aliases next_hop
          ON next_hop.board_type = ${board} AND next_hop.alias_uuid = alias_path.uuid
       WHERE NOT alias_path.cycle AND alias_path.depth < ${ALIAS_HOP_LIMIT}
         AND next_hop.alias_uuid <> next_hop.canonical_uuid
    )
    SELECT alias_path.uuid FROM alias_path
     WHERE NOT alias_path.cycle
       AND NOT EXISTS (
         SELECT 1 FROM board_climb_aliases further
          WHERE further.board_type = ${board} AND further.alias_uuid = alias_path.uuid
            AND further.alias_uuid <> further.canonical_uuid
       )
     LIMIT 1
  ), ${climb})`;
}

/**
 * Every climb uuid that can resolve to each canonical climb: the climb itself
 * and the aliases that point at it, directly or through other aliases. A
 * member that sits on a cycle or past the hop limit resolves to itself
 * instead, so readers check each row's resolved canonical climb as well.
 */
export async function climbMembers(
  transaction: FeedTransaction,
  canonicalClimbs: readonly ClimbRef[],
): Promise<Map<string, string[]>> {
  const members = new Map<string, string[]>();
  if (canonicalClimbs.length === 0) {
    return members;
  }
  const wanted = sql.join(
    canonicalClimbs.map((ref) => sql`(${ref.boardType}::text, ${ref.climbUuid}::text)`),
    sql`, `,
  );
  const rows = (await transaction.execute(sql`
    WITH RECURSIVE wanted(board_type, canonical_uuid) AS (VALUES ${wanted}),
    member(board_type, canonical_uuid, member_uuid, depth) AS (
      SELECT board_type, canonical_uuid, canonical_uuid, 0 FROM wanted
      UNION
      SELECT member.board_type, member.canonical_uuid, alias.alias_uuid, member.depth + 1
        FROM member
        JOIN board_climb_aliases alias
          ON alias.board_type = member.board_type AND alias.canonical_uuid = member.member_uuid
         AND alias.alias_uuid <> alias.canonical_uuid
       WHERE member.depth < ${ALIAS_HOP_LIMIT}
    )
    SELECT DISTINCT board_type, canonical_uuid, member_uuid FROM member
  `)) as unknown as Array<{ board_type: string; canonical_uuid: string; member_uuid: string }>;
  for (const row of rows) {
    const key = `${row.board_type}:${row.canonical_uuid}`;
    members.set(key, [...(members.get(key) ?? []), row.member_uuid]);
  }
  return members;
}

/**
 * The canonical climb of each `(board, climb)` a writer named, keyed by
 * `climbKeyOf` of the named climb. Outbox source keys carry the climb the
 * writer touched, which may be an alias; every group key uses the canonical
 * climb.
 */
export async function canonicalClimbsOf(
  transaction: FeedTransaction,
  climbs: readonly ClimbRef[],
): Promise<Map<string, string>> {
  const canonical = new Map<string, string>();
  if (climbs.length === 0) {
    return canonical;
  }
  const wanted = sql.join(
    climbs.map((ref) => sql`(${ref.boardType}::text, ${ref.climbUuid}::text)`),
    sql`, `,
  );
  const rows = (await transaction.execute(sql`
    SELECT wanted.board_type, wanted.climb_uuid,
           ${canonicalClimbSql(sql`wanted.board_type`, sql`wanted.climb_uuid`)} AS canonical_uuid
      FROM (VALUES ${wanted}) AS wanted(board_type, climb_uuid)
  `)) as unknown as Array<{ board_type: string; climb_uuid: string; canonical_uuid: string }>;
  for (const row of rows) {
    canonical.set(climbSourceId(row.board_type, row.climb_uuid), row.canonical_uuid);
  }
  return canonical;
}
