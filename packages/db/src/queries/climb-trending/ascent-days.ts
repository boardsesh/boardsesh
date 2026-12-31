import { and, eq, lt, max, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAscentDays } from '../../schema/app/climb-trending';
import { boardClimbAliases, boardClimbStats } from '../../schema/boards/unified';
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

/** One angle may gain this many ascents a day, or this share of its count, before we stop calling it climbing. */
const MAX_DAILY_GAIN = 50;
const MAX_DAILY_GAIN_SHARE = 0.25;

/**
 * A merge changes the count some time after the alias appears: the stats are
 * recomputed later, and synced later still.
 */
const MERGE_SETTLE_DAYS = 7;

/**
 * Two recorded days may be this far apart. The weekly history has a point every
 * 7 or 8 days, so more than this means the counts stopped.
 */
export const MAX_RECORD_GAP_DAYS = 9;

/** Climbs after `after`, up to and including `through`; null means no limit on that side. */
export type ClimbRange = { after: string | null; through: string | null };

/** The stats rows updated since the last run, through `board_climb_stats_sync_cursor_idx`; the whole board without a `since`. */
function changedStatsCondition(boardType: string, since: string | null): SQL {
  return sql`board_type = ${boardType}
      ${since === null ? sql`` : sql`AND updated_at >= ${since}::timestamp - ${WATERMARK_SLACK}::interval`}`;
}

/** The changed rows of {@link currentCounts} cut into ranges of about `size` rows. One range on a quiet night. */
export async function changedClimbRanges(
  db: Db,
  boardType: string,
  since: string | null,
  size: number,
): Promise<ClimbRange[]> {
  const bounds = rowsOf<{ climb_uuid: string }>(
    await db.execute(sql`
      SELECT climb_uuid FROM (
        SELECT climb_uuid, row_number() OVER (ORDER BY climb_uuid) AS position
        FROM ${boardClimbStats} WHERE ${changedStatsCondition(boardType, since)}
      ) numbered
      WHERE position % ${size}::int = 0 ORDER BY climb_uuid`),
  ).map((row) => row.climb_uuid);
  return [null, ...bounds].map((after, index) => ({ after, through: bounds[index] ?? null }));
}

/** Today's counts of the climbs in `range` whose stats rows changed since the last run. */
export function currentCounts(boardType: string, since: string | null, { after, through }: ClimbRange): SQL {
  return sql`SELECT climb_uuid, angle, COALESCE(ascensionist_count, 0) AS ascents
    FROM ${boardClimbStats}
    WHERE ${changedStatsCondition(boardType, since)}
      ${after === null ? sql`` : sql`AND climb_uuid > ${after}`}
      ${through === null ? sql`` : sql`AND climb_uuid <= ${through}`}`;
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
 * Whether the manufacturer's sync changed any of the board's counts since
 * `since`. Setting `upstream_synced_at` also sets `updated_at`, so the cursor
 * index narrows the read to the rows touched since then.
 */
export async function hasUpstreamCountsSince(db: Db, boardType: string, since: string): Promise<boolean> {
  const [row] = rowsOf<{ synced: boolean }>(
    await db.execute(sql`
      SELECT EXISTS (
        SELECT 1 FROM ${boardClimbStats}
        WHERE board_type = ${boardType} AND updated_at >= ${since}::timestamp AND upstream_synced_at >= ${since}::timestamp
      ) AS synced`),
  );
  return row?.synced ?? false;
}

/** The newest recorded day before `day`, or null. */
export async function lastRecordedDay(db: Db, boardType: string, day: string): Promise<string | null> {
  const [row] = await db
    .select({ last: max(boardClimbAscentDays.day) })
    .from(boardClimbAscentDays)
    .where(and(eq(boardClimbAscentDays.boardType, boardType), lt(boardClimbAscentDays.day, day)));
  return row?.last ?? null;
}

/**
 * The longest stretch without a recorded day between `start` and `end`, in
 * days. Null when nothing on record reaches back to `start`. Hops from day to
 * day through `board_climb_ascent_days_board_day_idx`, one row each.
 */
export async function longestRecordGap(db: Db, boardType: string, start: string, end: string): Promise<number | null> {
  const nextDay = (after: SQL) => sql`(SELECT min(day) FROM ${boardClimbAscentDays}
    WHERE board_type = ${boardType} AND day > ${after} AND day <= ${end}::date)`;
  const [row] = rowsOf<{ gap: number | null }>(
    await db.execute(sql`
      WITH RECURSIVE recorded AS (
        SELECT max(day) AS day FROM ${boardClimbAscentDays} WHERE board_type = ${boardType} AND day <= ${start}::date
        UNION ALL
        SELECT ${nextDay(sql`recorded.day`)} FROM recorded WHERE recorded.day IS NOT NULL
      )
      SELECT CASE WHEN bool_or(day <= ${start}::date) THEN max(gap) END::int AS gap
      FROM (
        SELECT day, COALESCE(lead(day) OVER (ORDER BY day), ${end}::date) - GREATEST(day, ${start}::date) AS gap
        FROM recorded WHERE day IS NOT NULL
      ) stretches`),
  );
  return row?.gap ?? null;
}

/**
 * Record the counts that differ from each key's newest row on or before `day`.
 *
 * `gained` is how far the count went past the highest one on record, so a count
 * that dips and recovers gains nothing. It is also 0 when the change was not
 * climbing:
 *
 * - the climb is on record for the first time: one that reaches our catalogue
 *   late arrives with years of ascents. A new angle of a climb already on
 *   record starts from zero, so its count is a gain;
 * - another climb was merged into it since the last row, or in the week before;
 * - one angle jumped further than climbers can take it.
 *
 * Folding the same counts again writes nothing. A second, different count on
 * one day replaces that day's row. A day's counts can be folded in parts: a row
 * depends only on earlier days and on its own key.
 *
 * The lookups say `day + 0` to keep `day` out of the index conditions. On a
 * table without statistics, as on the first run, Postgres otherwise takes
 * `board_climb_ascent_days_board_day_idx` for them and reads every row of the
 * board for each count, the ones this statement has just inserted included:
 * 40,000 history rows took 17 s instead of 0.2 s, and the time grows with the square.
 */
export async function foldAscentCounts(db: Db, boardType: string, day: string, counts: SQL): Promise<number> {
  const result = await db.execute(sql`
    WITH board AS (
      SELECT GREATEST(${day}::date - COALESCE(max(day), ${day}::date - 1), 1) AS days_since_last
      FROM ${boardClimbAscentDays} WHERE board_type = ${boardType} AND day < ${day}::date
    ),
    written AS (
      INSERT INTO ${boardClimbAscentDays} AS recorded
        (board_type, climb_uuid, angle, day, ascensionist_count, gained)
      SELECT ${boardType}, counts.climb_uuid, counts.angle, ${day}::date, counts.ascents,
        CASE
          WHEN counts.ascents <= COALESCE(previous.highest, 0) THEN 0
          WHEN previous.highest IS NULL AND NOT EXISTS (
            SELECT 1 FROM ${boardClimbAscentDays} known
            WHERE known.board_type = ${boardType} AND known.climb_uuid = counts.climb_uuid AND known.day + 0 < ${day}::date
          ) THEN 0
          WHEN counts.ascents - COALESCE(previous.highest, 0)
            > GREATEST(${MAX_DAILY_GAIN}::float8, ${MAX_DAILY_GAIN_SHARE}::float8 * COALESCE(previous.highest, 0))
              * (SELECT days_since_last FROM board) THEN 0
          WHEN EXISTS (
            SELECT 1 FROM ${boardClimbAliases} merged
            WHERE merged.board_type = ${boardType} AND merged.canonical_uuid = counts.climb_uuid
              AND merged.first_seen_at < ${day}::date + 1
              AND merged.first_seen_at >= LEAST(previous.last_day, ${day}::date - ${MERGE_SETTLE_DAYS}::int)
          ) THEN 0
          ELSE counts.ascents - COALESCE(previous.highest, 0)
        END
      FROM (${counts}) counts
      LEFT JOIN LATERAL (
        SELECT max(earlier.ascensionist_count) FILTER (WHERE earlier.day < ${day}::date) AS highest,
          max(earlier.day) FILTER (WHERE earlier.day < ${day}::date) AS last_day,
          (array_agg(earlier.ascensionist_count ORDER BY earlier.day DESC))[1] AS latest
        FROM ${boardClimbAscentDays} earlier
        WHERE earlier.board_type = ${boardType} AND earlier.climb_uuid = counts.climb_uuid
          AND earlier.angle = counts.angle AND earlier.day + 0 <= ${day}::date
      ) previous ON true
      WHERE counts.ascents IS DISTINCT FROM previous.latest
        AND (previous.latest IS NOT NULL OR counts.ascents > 0)
      ON CONFLICT (board_type, climb_uuid, angle, day) DO UPDATE SET
        gained = excluded.gained,
        ascensionist_count = excluded.ascensionist_count
      RETURNING 1
    )
    SELECT count(*)::int AS written FROM written`);
  return rowsOf<{ written: number }>(result)[0]?.written ?? 0;
}

/** Delete up to `limit` of the board's rows that match `condition` (on `old`). Returns how many went. */
async function deleteAscentDays(db: Db, boardType: string, condition: SQL, limit: number): Promise<number> {
  const result = await db.execute(sql`
    WITH deleted AS (
      DELETE FROM ${boardClimbAscentDays} WHERE ctid = ANY (ARRAY(
        SELECT old.ctid FROM ${boardClimbAscentDays} old
        WHERE old.board_type = ${boardType} AND ${condition}
        LIMIT ${limit}::int
      ))
      RETURNING 1
    )
    SELECT count(*)::int AS removed FROM deleted`);
  return rowsOf<{ removed: number }>(result)[0]?.removed ?? 0;
}

/** Drop up to `limit` rows older than `before` that a newer row of the same key replaced. */
export async function pruneAscentDays(db: Db, boardType: string, before: string, limit: number): Promise<number> {
  return deleteAscentDays(
    db,
    boardType,
    sql`old.day < ${before}::date AND EXISTS (
      SELECT 1 FROM ${boardClimbAscentDays} newer
      WHERE newer.board_type = old.board_type AND newer.climb_uuid = old.climb_uuid
        AND newer.angle = old.angle AND newer.day > old.day
    )`,
    limit,
  );
}

/** Drop up to `limit` rows recorded on `day`. */
export async function discardAscentDay(db: Db, boardType: string, day: string, limit: number): Promise<number> {
  return deleteAscentDays(db, boardType, sql`old.day = ${day}::date`, limit);
}
