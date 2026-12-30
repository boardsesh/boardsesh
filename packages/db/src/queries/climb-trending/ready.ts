import { and, isNotNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { boardClimbTrending, boardClimbTrendingRuns } from '../../schema/app/climb-trending';

/** A result older than this is a job that stopped, not a quiet board. Two nights. */
export const TRENDING_FRESH_HOURS = 48;

/**
 * Nightly runs a board needs before its app rows may be shown. The backfill
 * only has weekly points, so until then a 7-day window can hold up to two
 * weeks of ascents.
 */
export const TRENDING_APP_NIGHTS = 7;

/**
 * The board has a current answer. For a query on `board_climb_trending_runs`,
 * joined on `board_type`. False: show nothing and say it is not ready. True
 * with no trending rows: nothing is rising.
 */
export function trendingBoardReadyCondition(now: Date = new Date()): SQL {
  const oldest = new Date(now.getTime() - TRENDING_FRESH_HOURS * 3_600_000).toISOString();
  return sql`(${isNotNull(boardClimbTrendingRuns.computedAt)} AND ${boardClimbTrendingRuns.computedAt} >= ${oldest}::timestamptz AT TIME ZONE 'UTC')`;
}

/**
 * The row may be shown: its board is ready, and an app row has a full week of
 * nightly counts behind it. For a query on `board_climb_trending` joined with
 * `board_climb_trending_runs` on `board_type`. It says nothing about the climb,
 * which still needs its own visibility check.
 */
export function trendingRowReadyCondition(now: Date = new Date()): SQL {
  const dailySince = new Date(now.getTime() - (TRENDING_APP_NIGHTS - 1) * 86_400_000).toISOString().slice(0, 10);
  return sql`(${and(
    trendingBoardReadyCondition(now),
    or(ne(boardClimbTrending.source, 'app'), lte(boardClimbTrendingRuns.dailySince, dailySince)),
  )})`;
}
