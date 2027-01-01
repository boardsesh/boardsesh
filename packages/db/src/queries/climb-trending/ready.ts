import { and, isNotNull, lte, ne, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { boardClimbTrending, boardClimbTrendingRuns } from '../../schema/app/climb-trending';

/** A result older than this is a job that stopped, not a quiet board. Two nights. */
export const TRENDING_FRESH_HOURS = 48;

/**
 * Nightly runs a board needs before its app rows may be shown. The backfill
 * only has weekly points, so until then a 7-day window can hold up to two
 * weeks of ascents.
 */
export const TRENDING_APP_NIGHTS = 7;

/** Set by a run that finished in the last {@link TRENDING_FRESH_HOURS} hours. NULL is not fresh. */
function isFresh(computedAt: SQLWrapper, now: Date): SQL {
  const oldest = new Date(now.getTime() - TRENDING_FRESH_HOURS * 3_600_000).toISOString();
  return sql`(${isNotNull(computedAt)} AND ${computedAt} >= ${oldest}::timestamptz AT TIME ZONE 'UTC')`;
}

/**
 * The job is keeping up with the board. For a query on
 * `board_climb_trending_runs`, joined on `board_type`. False: show nothing and
 * say it is not ready. True says nothing about one layout and window: the
 * breaker may be holding its list back. Rows need `trendingRowReadyCondition`.
 */
export function trendingBoardReadyCondition(now: Date = new Date()): SQL {
  return isFresh(boardClimbTrendingRuns.computedAt, now);
}

/**
 * The row may be shown: its board is ready, a recent run stored its layout and
 * window (one the breaker keeps holding back goes stale by itself), and an app
 * row has a full week of nightly counts behind it. For a query on
 * `board_climb_trending` joined with `board_climb_trending_runs` on
 * `board_type`. It says nothing about the climb, which still needs its own
 * visibility check.
 */
export function trendingRowReadyCondition(now: Date = new Date()): SQL {
  const dailySince = new Date(now.getTime() - (TRENDING_APP_NIGHTS - 1) * 86_400_000).toISOString().slice(0, 10);
  return sql`(${and(
    trendingBoardReadyCondition(now),
    isFresh(boardClimbTrending.computedAt, now),
    or(ne(boardClimbTrending.source, 'app'), lte(boardClimbTrendingRuns.dailySince, dailySince)),
  )})`;
}
