import { and, eq, gte, inArray, lt, max, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAscentDays } from '../../schema/app/climb-trending';
import { boardClimbStats, boardClimbStatsHistory } from '../../schema/boards/unified';
import { rowsOf } from '../util/rows';

/**
 * The app half of trending: `board_climb_ascent_days`, the daily record of
 * `ascensionist_count` changes (docs/data/trending.md).
 */

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Re-read stats rows stamped up to this long before the last run's newest one:
 * `updated_at` is set when a row is written, not when its transaction commits.
 */
const WATERMARK_SLACK = '1 hour';

/** One day's weekly snapshot of one board, as an id range of `board_climb_stats_history`. */
export type HistorySnapshot = { boardType: string; day: string; firstId: string; lastId: string };

/**
 * The weekly snapshots taken since `since`, oldest first. The table has no
 * index on `created_at`, so this is one scan of it: call it once per run, for
 * every board still to be built.
 */
export async function listHistorySnapshots(
  db: Db,
  boardTypes: readonly string[],
  since: string,
): Promise<HistorySnapshot[]> {
  const day = sql<string>`${boardClimbStatsHistory.createdAt}::date::text`;
  return db
    .select({
      boardType: boardClimbStatsHistory.boardType,
      day,
      firstId: sql<string>`min(${boardClimbStatsHistory.id})::text`,
      lastId: sql<string>`max(${boardClimbStatsHistory.id})::text`,
    })
    .from(boardClimbStatsHistory)
    .where(
      and(inArray(boardClimbStatsHistory.boardType, [...boardTypes]), gte(boardClimbStatsHistory.createdAt, since)),
    )
    .groupBy(boardClimbStatsHistory.boardType, day)
    .orderBy(boardClimbStatsHistory.boardType, day);
}

/** The counts in one weekly snapshot, read through the primary key. */
export function snapshotCounts({ boardType, day, firstId, lastId }: HistorySnapshot): SQL {
  return sql`SELECT climb_uuid, angle, max(ascensionist_count) AS ascents
    FROM ${boardClimbStatsHistory}
    WHERE id BETWEEN ${firstId}::bigint AND ${lastId}::bigint
      AND board_type = ${boardType} AND created_at::date = ${day}::date AND ascensionist_count IS NOT NULL
    GROUP BY climb_uuid, angle`;
}

/**
 * Today's counts of the stats rows updated since the last run, through
 * `board_climb_stats_sync_cursor_idx`; of the whole board without a `since`.
 */
export function currentCounts(boardType: string, since: string | null): SQL {
  return sql`SELECT climb_uuid, angle, COALESCE(ascensionist_count, 0) AS ascents
    FROM ${boardClimbStats}
    WHERE board_type = ${boardType}
      ${since === null ? sql`` : sql`AND updated_at >= ${since}::timestamp - ${WATERMARK_SLACK}::interval`}`;
}

/** Read before any count, so a row written during the run is read now or again tomorrow. */
export async function statsHighWaterMark(db: Db, boardType: string): Promise<string | null> {
  const [row] = await db
    .select({ through: sql<string | null>`${max(boardClimbStats.updatedAt)}::text` })
    .from(boardClimbStats)
    .where(eq(boardClimbStats.boardType, boardType));
  return row?.through ?? null;
}

/**
 * Record the counts that differ from each key's newest row on or before `day`.
 *
 * A climb nobody recorded before starts at its count with nothing gained: a
 * climb that reaches our catalogue late arrives with years of ascents. A new
 * angle of a climb already on record starts from zero, so its count is a gain.
 *
 * Folding the same counts again writes nothing. A second, different count on
 * one day adds to that day's row.
 */
export async function foldAscentCounts(db: Db, boardType: string, day: string, counts: SQL): Promise<number> {
  const result = await db.execute(sql`
    WITH written AS (
      INSERT INTO ${boardClimbAscentDays} AS recorded
        (board_type, climb_uuid, angle, day, ascensionist_count, gained)
      SELECT ${boardType}, counts.climb_uuid, counts.angle, ${day}::date, counts.ascents,
        CASE
          WHEN previous.ascents IS NOT NULL THEN counts.ascents - previous.ascents
          WHEN EXISTS (
            SELECT 1 FROM ${boardClimbAscentDays} known
            WHERE known.board_type = ${boardType} AND known.climb_uuid = counts.climb_uuid AND known.day < ${day}::date
          ) THEN counts.ascents
          ELSE 0
        END
      FROM (${counts}) counts
      LEFT JOIN LATERAL (
        SELECT earlier.ascensionist_count AS ascents
        FROM ${boardClimbAscentDays} earlier
        WHERE earlier.board_type = ${boardType} AND earlier.climb_uuid = counts.climb_uuid
          AND earlier.angle = counts.angle AND earlier.day <= ${day}::date
        ORDER BY earlier.day DESC
        LIMIT 1
      ) previous ON true
      WHERE counts.ascents IS DISTINCT FROM previous.ascents
        AND (previous.ascents IS NOT NULL OR counts.ascents > 0)
      ON CONFLICT (board_type, climb_uuid, angle, day) DO UPDATE SET
        gained = recorded.gained + (excluded.ascensionist_count - recorded.ascensionist_count),
        ascensionist_count = excluded.ascensionist_count
      RETURNING 1
    )
    SELECT count(*)::int AS written FROM written`);
  return rowsOf<{ written: number }>(result)[0]?.written ?? 0;
}

/** Drop rows older than `before` that a newer row of the same key replaced. */
export async function pruneAscentDays(db: Db, boardType: string, before: string): Promise<void> {
  await db.delete(boardClimbAscentDays).where(
    and(
      eq(boardClimbAscentDays.boardType, boardType),
      lt(boardClimbAscentDays.day, before),
      sql`EXISTS (
        SELECT 1 FROM ${boardClimbAscentDays} newer
        WHERE newer.board_type = ${boardClimbAscentDays.boardType}
          AND newer.climb_uuid = ${boardClimbAscentDays.climbUuid}
          AND newer.angle = ${boardClimbAscentDays.angle}
          AND newer.day > ${boardClimbAscentDays.day}
      )`,
    ),
  );
}
