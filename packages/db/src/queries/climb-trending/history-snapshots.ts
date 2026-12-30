import { and, gte, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbStatsHistory } from '../../schema/boards/unified';
import { rowsOf } from '../util/rows';
import { setSerialPlan } from '../util/serial-plan';

/** The weekly `board_climb_stats_history` snapshots that backfill `board_climb_ascent_days`. */

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// Not `1n`: the web app compiles this file for a target without BigInt literals.
const ONE = BigInt(1);
const TWO = BigInt(2);

/** One day's weekly snapshot of one board, as an id range of `board_climb_stats_history`. */
export type HistorySnapshot = { boardType: string; day: string; firstId: string; lastId: string };

/**
 * The first id written on or after `since`, or null when there is none. The
 * table has no index on `created_at`, but ids are handed out in time order, so
 * this halves the id range through the primary key: about 30 one-row reads.
 */
async function firstHistoryIdSince(db: Db, since: string): Promise<bigint | null> {
  const probe = async (fromId: bigint) => {
    const [row] = rowsOf<{ id: string; recent: boolean }>(
      await db.execute(sql`
        SELECT id::text AS id, created_at >= ${since}::timestamp AS recent
        FROM ${boardClimbStatsHistory} WHERE id >= ${fromId.toString()}::bigint ORDER BY id LIMIT 1`),
    );
    return row ? { id: BigInt(row.id), recent: row.recent } : null;
  };
  const [bounds] = rowsOf<{ first: string | null; last: string | null }>(
    await db.execute(sql`SELECT min(id)::text AS first, max(id)::text AS last FROM ${boardClimbStatsHistory}`),
  );
  if (!bounds?.first || !bounds.last) {
    return null;
  }
  let low = BigInt(bounds.first);
  let high = BigInt(bounds.last) + ONE;
  let found: bigint | null = null;
  while (low < high) {
    const middle = (low + high) / TWO;
    const row = await probe(middle);
    if (row === null || row.recent) {
      found = row?.id ?? found;
      high = middle;
    } else {
      low = row.id + ONE;
    }
  }
  return found;
}

/** The weekly snapshots taken since `since` (`YYYY-MM-DD`), oldest first. One range read for all the boards asked for. */
export async function listHistorySnapshots(
  db: Db,
  boardTypes: readonly string[],
  since: string,
): Promise<HistorySnapshot[]> {
  const firstId = await firstHistoryIdSince(db, since);
  if (firstId === null) {
    return [];
  }
  const day = sql<string>`${boardClimbStatsHistory.createdAt}::date::text`;
  return db.transaction(async (transaction) => {
    await setSerialPlan(transaction);
    return transaction
      .select({
        boardType: boardClimbStatsHistory.boardType,
        day,
        firstId: sql<string>`min(${boardClimbStatsHistory.id})::text`,
        lastId: sql<string>`max(${boardClimbStatsHistory.id})::text`,
      })
      .from(boardClimbStatsHistory)
      .where(
        and(
          gte(boardClimbStatsHistory.id, firstId),
          inArray(boardClimbStatsHistory.boardType, [...boardTypes]),
          gte(boardClimbStatsHistory.createdAt, since),
        ),
      )
      .groupBy(boardClimbStatsHistory.boardType, day)
      .orderBy(boardClimbStatsHistory.boardType, day);
  });
}

/** The counts in one weekly snapshot, read through the primary key. */
export function snapshotCounts({ boardType, day, firstId, lastId }: HistorySnapshot): SQL {
  return sql`SELECT climb_uuid, angle, max(ascensionist_count) AS ascents
    FROM ${boardClimbStatsHistory}
    WHERE id BETWEEN ${firstId}::bigint AND ${lastId}::bigint
      AND board_type = ${boardType} AND created_at::date = ${day}::date AND ascensionist_count IS NOT NULL
    GROUP BY climb_uuid, angle`;
}
