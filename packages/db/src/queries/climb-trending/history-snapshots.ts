import { and, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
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

/** History rows read by one listing statement: about 4,500 heap pages. */
const LISTING_RANGE_IDS = BigInt(250_000);

/** An inclusive range of `board_climb_stats_history` ids. */
export type HistoryIdRange = { firstId: string; lastId: string };

/** `firstId` to `lastId` in consecutive ranges of at most `size` ids. */
export function splitIdRange({ firstId, lastId }: HistoryIdRange, size: bigint): HistoryIdRange[] {
  const end = BigInt(lastId);
  const ranges: HistoryIdRange[] = [];
  for (let start = BigInt(firstId); start <= end; start += size) {
    const last = start + size - ONE;
    ranges.push({ firstId: start.toString(), lastId: (last < end ? last : end).toString() });
  }
  return ranges;
}

/**
 * The weekly snapshots taken since `since` (`YYYY-MM-DD`), oldest first, for
 * all the boards asked for. The table holds millions of rows since then, so it
 * is read in id ranges; `onRange` hears about each one before it is read.
 */
export async function listHistorySnapshots(
  db: Db,
  boardTypes: readonly string[],
  since: string,
  onRange: (index: number, total: number) => void = () => {},
): Promise<HistorySnapshot[]> {
  const firstId = await firstHistoryIdSince(db, since);
  const [newest] = await db
    .select({ id: sql<string | null>`max(${boardClimbStatsHistory.id})::text` })
    .from(boardClimbStatsHistory);
  if (firstId === null || !newest?.id) {
    return [];
  }
  const day = sql<string>`${boardClimbStatsHistory.createdAt}::date::text`;
  const snapshots = new Map<string, HistorySnapshot>();
  const ranges = splitIdRange({ firstId: firstId.toString(), lastId: newest.id }, LISTING_RANGE_IDS);
  for (const [index, range] of ranges.entries()) {
    onRange(index, ranges.length);
    const found = await db.transaction(async (transaction) => {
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
            gte(boardClimbStatsHistory.id, BigInt(range.firstId)),
            lte(boardClimbStatsHistory.id, BigInt(range.lastId)),
            inArray(boardClimbStatsHistory.boardType, [...boardTypes]),
            gte(boardClimbStatsHistory.createdAt, since),
          ),
        )
        .groupBy(boardClimbStatsHistory.boardType, day);
    });
    for (const part of found) {
      const key = `${part.boardType}:${part.day}`;
      // Ranges are read in id order, so an earlier part holds the first id.
      snapshots.set(key, { ...part, firstId: snapshots.get(key)?.firstId ?? part.firstId });
    }
  }
  return [...snapshots.values()].sort(
    (left, right) => left.boardType.localeCompare(right.boardType) || left.day.localeCompare(right.day),
  );
}

/**
 * The counts of one weekly snapshot in `range`, read through the primary key.
 * The snapshot job writes each climb and angle once, so ranges of one snapshot
 * can be folded one after the other.
 */
export function snapshotCounts({ boardType, day }: HistorySnapshot, range: HistoryIdRange): SQL {
  return sql`SELECT climb_uuid, angle, max(ascensionist_count) AS ascents
    FROM ${boardClimbStatsHistory}
    WHERE id BETWEEN ${range.firstId}::bigint AND ${range.lastId}::bigint
      AND board_type = ${boardType} AND created_at::date = ${day}::date AND ascensionist_count IS NOT NULL
    GROUP BY climb_uuid, angle`;
}
