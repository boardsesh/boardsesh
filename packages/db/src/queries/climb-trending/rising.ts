import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbAscentDays, type BoardClimbTrending } from '../../schema/app/climb-trending';
import { boardseshTicks } from '../../schema/app/ascents';
import { boardClimbAliases, boardClimbs } from '../../schema/boards/unified';
import { unavailableCatalogClimbCondition } from '../climbs/withdrawn-catalog-climbs';
import { contentVisibilityCondition, publicClimbCondition } from '../privacy';
import { rowsOf } from '../util/rows';

/**
 * Which climbs are rising on their board (docs/data/trending.md): more
 * climbers in the window than the climb's share of its board predicts.
 */

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export type TrendingWindow = {
  /** Length of the window, in days. */
  days: number;
  /** Length of the period before it that sets what is usual. A multiple of `days`. */
  baselineDays: number;
};

export const TRENDING_WINDOWS: readonly TrendingWindow[] = [
  { days: 7, baselineDays: 28 },
  // For boards and grades too quiet for a week to say anything.
  { days: 28, baselineDays: 56 },
];

/** How far back the longest window and its baseline reach. */
export const TRENDING_REACH_DAYS = Math.max(...TRENDING_WINDOWS.map((window) => window.days + window.baselineDays));

/** Climbs set in the last 30 days belong to the New list, never to Trending. */
export const NEW_CLIMB_DAYS = 30;

const MIN_CLIMBERS = 3;
/**
 * {@link MIN_CLIMBERS} over 28 days on a board that uses app counts: with 3,
 * Tension sits at the breaker's limit by chance (docs/data/trending.md). For
 * every climb on the board, whichever count won: a tie goes to our logs.
 */
const MIN_CLIMBERS_APP_BOARD_28_DAYS = 5;
/** Climbers must be at least this many times the expected number (plus half a climber)... */
const MIN_RATIO = 2;
/** ...and this many climbers above it. */
const MIN_EXTRA_CLIMBERS = 2;
/**
 * One busy evening is a session, not a trend: our logs must be spread at least
 * this far apart. Hours, not dates, because an evening in California runs
 * across midnight UTC.
 */
const MIN_LOG_SPREAD_HOURS = 18;
/**
 * An app count is ascents, not people: one climber at three angles is three,
 * and a send logged here and pushed to the app can count twice for a while. So
 * one angle alone must gain this many...
 */
const MIN_APP_GAIN_ONE_ANGLE = 3;
/** ...and a gain smaller than this must come from two or more recorded days, for the busy evening again. */
const APP_GAIN_NEEDING_TWO_DAYS = 10;
/** A climb set more recently than this many days before the window has no usual level to rise from. */
const MIN_EXPOSURE_DAYS = 14;

/** A board with more rising climbs than this, and than the share below, has bad counts rather than a big week. */
const BREAKER_MIN_RISING = 200;
const BREAKER_RISING_SHARE = 0.05;

/** The most climbs that may rise in one window on a board (layout) where `activeClimbs` were climbed in it. */
export function risingBreakerThreshold(activeClimbs: number): number {
  return Math.max(BREAKER_MIN_RISING, Math.ceil(activeClimbs * BREAKER_RISING_SHARE));
}

type ClimbDates = { publishedAt: SQLWrapper; createdAt: SQLWrapper };

/** The day a climb was set, as `YYYY-MM-DD` text. */
function climbSetDay(climb: ClimbDates): SQL {
  return sql`left(COALESCE(${climb.publishedAt}, ${climb.createdAt}), 10)`;
}

/**
 * Set in the last {@link NEW_CLIMB_DAYS} days, counted from `today` (UTC,
 * `YYYY-MM-DD`). The date is when the climb was published, else when it was
 * created: a draft that sat for a year is new the day it goes public. Both
 * columns are free text starting with an ISO date, so this compares text
 * instead of casting. An undated climb is not new.
 */
export function newClimbCondition(climb: ClimbDates, today: string): SQL {
  return sql`COALESCE(${climbSetDay(climb)} > (${today}::date - ${NEW_CLIMB_DAYS}::int)::text, false)`;
}

export type RisingClimb = Omit<BoardClimbTrending, 'computedAt'>;

/** A rising climb, and how many climbs of its layout were climbed in the window (for the breaker). */
export type RisingClimbRow = RisingClimb & { activeClimbs: number };

function inList(column: SQL, values: readonly string[]): SQL {
  return values.length === 0
    ? sql`false`
    : sql`${column} IN (${sql.join(
        values.map((value) => sql`${value}`),
        sql`, `,
      )})`;
}

/**
 * The rising climbs of every layout of `boardTypes` in `window`, as of `today`
 * (UTC). One read of our logs for all the boards. The logs count up to the end
 * of yesterday, so a rerun on the same day sees the same window; the app counts
 * are the ones today's run recorded.
 *
 * `appCountBoards` are the boards whose app counts are on record without a hole
 * from the start of the baseline until today. The rest use our logs alone: with
 * half a baseline, half the board looks like it came out of nowhere.
 *
 * Run it in a transaction with parallel plans off and a statement timeout
 * (`boundedRead` in the job).
 */
export async function findRisingClimbs(
  db: Db,
  boardTypes: readonly string[],
  window: TrendingWindow,
  today: string,
  appCountBoards: readonly string[],
): Promise<RisingClimbRow[]> {
  const windowStart = sql`(${today}::date - ${window.days}::int)`;
  const baselineStart = sql`(${today}::date - ${window.days + window.baselineDays}::int)`;
  const listedClimb = sql`(${publicClimbCondition({ isDraft: sql`climb.is_draft`, isListed: sql`climb.is_listed` })}
    AND NOT climb.is_hidden
    AND NOT ${unavailableCatalogClimbCondition(sql`climb.`)})`;
  const minClimbers =
    window.days === 28
      ? sql`CASE WHEN ${inList(sql`scored.board_type`, appCountBoards)}
          THEN ${MIN_CLIMBERS_APP_BOARD_28_DAYS}::int ELSE ${MIN_CLIMBERS}::int END`
      : sql`${MIN_CLIMBERS}::int`;

  const statement = sql`
    WITH recorded AS (
      SELECT day_row.board_type, day_row.climb_uuid, day_row.angle, day_row.gained, day_row.day,
        day_row.day > ${windowStart} AS in_window
      FROM ${boardClimbAscentDays} day_row
      WHERE ${inList(sql`day_row.board_type`, appCountBoards)}
        AND day_row.day > ${baselineStart} AND day_row.day <= ${today}::date AND day_row.gained > 0
    ),
    app_angles AS (
      SELECT board_type, climb_uuid, angle,
        COALESCE(sum(gained) FILTER (WHERE in_window), 0) AS gained_now,
        COALESCE(sum(gained) FILTER (WHERE NOT in_window), 0) AS gained_before,
        min(day) FILTER (WHERE in_window) AS first_gain,
        max(day) FILTER (WHERE in_window) AS last_gain
      FROM recorded GROUP BY board_type, climb_uuid, angle
    ),
    -- The days come from app_angles, not from a second read of recorded joined
    -- here: without table statistics that join was a nested loop over all pairs.
    app AS (
      SELECT climb.board_type, climb.layout_id, climb.uuid AS climb_uuid,
        sum(app_angles.gained_now) AS climbers_now,
        sum(app_angles.gained_before) AS climbers_before,
        max(app_angles.gained_now) AS most_on_one_angle,
        max(app_angles.last_gain) > min(app_angles.first_gain) AS gained_on_several_days,
        (array_agg(app_angles.angle ORDER BY app_angles.gained_now DESC, app_angles.angle))[1] AS top_angle
      FROM app_angles
      JOIN ${boardClimbs} climb ON climb.uuid = app_angles.climb_uuid AND climb.board_type = app_angles.board_type
      WHERE ${listedClimb}
      GROUP BY climb.board_type, climb.layout_id, climb.uuid
    ),
    app_boards AS (
      SELECT board_type, layout_id, sum(climbers_now) AS climbers_now, sum(climbers_before) AS climbers_before
      FROM app GROUP BY board_type, layout_id
    ),
    -- period 0 is the window; 1, 2, ... are the equally long stretches before it.
    logs AS (
      SELECT climb.board_type, climb.layout_id, climb.uuid AS climb_uuid, tick.user_id, tick.angle, tick.status,
        tick.climbed_at,
        (${today}::date - 1 - tick.climbed_at::date) / ${window.days}::int AS period
      FROM ${boardseshTicks} tick
      LEFT JOIN ${boardClimbAliases} climb_alias
        ON climb_alias.board_type = tick.board_type AND climb_alias.alias_uuid = tick.climb_uuid
      JOIN ${boardClimbs} climb
        ON climb.uuid = COALESCE(climb_alias.canonical_uuid, tick.climb_uuid) AND climb.board_type = tick.board_type
      WHERE ${inList(sql`tick.board_type`, boardTypes)}
        AND tick.climbed_at >= ${baselineStart} AND tick.climbed_at < ${today}::date
        AND ${listedClimb}
        AND climb.user_id IS DISTINCT FROM tick.user_id
        AND ${contentVisibilityCondition('tick', sql`tick.uuid`, sql`tick.user_id`, null)}
    ),
    own AS (
      SELECT board_type, layout_id, climb_uuid,
        count(DISTINCT user_id) FILTER (WHERE period = 0) AS climbers_now,
        count(DISTINCT (user_id, period)) FILTER (WHERE period > 0) AS climbers_before,
        count(DISTINCT user_id) FILTER (WHERE period = 0 AND status IN ('flash', 'send')) AS sends,
        count(DISTINCT climbed_at::date) FILTER (WHERE period = 0) AS days,
        max(climbed_at) FILTER (WHERE period = 0) - min(climbed_at) FILTER (WHERE period = 0) AS spread,
        mode() WITHIN GROUP (ORDER BY angle) FILTER (WHERE period = 0) AS top_angle
      FROM logs GROUP BY board_type, layout_id, climb_uuid
    ),
    own_boards AS (
      SELECT board_type, layout_id,
        count(DISTINCT user_id) FILTER (WHERE period = 0) AS climbers_now,
        count(DISTINCT (user_id, period)) FILTER (WHERE period > 0) AS climbers_before
      FROM logs GROUP BY board_type, layout_id
    ),
    counted AS (
      SELECT board_type, layout_id, climb_uuid,
        COALESCE(app.climbers_now, 0) AS app_now, COALESCE(app.climbers_before, 0) AS app_before,
        app.top_angle AS app_angle,
        COALESCE(own.climbers_now, 0) AS own_now, COALESCE(own.climbers_before, 0) AS own_before,
        own.top_angle AS own_angle, own.spread,
        COALESCE(own.sends, 0) AS sends, COALESCE(own.days, 0) AS days,
        -- A tie goes to our logs, which know who climbed and when. So does an
        -- app count too small or too bunched up to be several climbers.
        COALESCE(app.climbers_now > COALESCE(own.climbers_now, 0)
          AND app.most_on_one_angle >= ${MIN_APP_GAIN_ONE_ANGLE}
          AND (app.climbers_now >= ${APP_GAIN_NEEDING_TWO_DAYS} OR app.gained_on_several_days), false) AS app_wins
      FROM app FULL JOIN own USING (board_type, layout_id, climb_uuid)
    ),
    scored AS (
      SELECT counted.board_type, counted.layout_id, counted.climb_uuid, counted.days, counted.spread, counted.app_wins,
        CASE WHEN app_wins THEN app_now ELSE own_now END AS climbers,
        CASE WHEN app_wins THEN app_now ELSE sends END AS sends,
        CASE WHEN app_wins THEN app_angle ELSE own_angle END AS top_angle,
        -- NULL, so never rising, on a board nobody climbed before the window.
        CASE WHEN app_wins
          THEN app_boards.climbers_now::float8 * app_before / NULLIF(app_boards.climbers_before, 0)
          ELSE own_boards.climbers_now::float8 * own_before / NULLIF(own_boards.climbers_before, 0)
        END AS share_of_board,
        count(*) FILTER (WHERE GREATEST(app_now, own_now) > 0)
          OVER (PARTITION BY counted.board_type, counted.layout_id) AS active_climbs
      FROM counted
      LEFT JOIN app_boards USING (board_type, layout_id)
      LEFT JOIN own_boards USING (board_type, layout_id)
    ),
    judged AS (
      SELECT scored.*,
        -- A climb set during the baseline had less time to collect its share.
        scored.share_of_board * ${window.baselineDays}::int / NULLIF(exposure.days, 0) AS expected
      FROM scored
      JOIN ${boardClimbs} climb ON climb.uuid = scored.climb_uuid
      CROSS JOIN LATERAL (
        SELECT count(*) AS days
        FROM generate_series(${window.days + 1}::int, ${window.days + window.baselineDays}::int) AS days_ago
        WHERE (${today}::date - days_ago)::text >= COALESCE(${climbSetDay({ publishedAt: sql`climb.published_at`, createdAt: sql`climb.created_at` })}, '')
      ) exposure
      WHERE scored.climbers >= ${minClimbers}
        AND (scored.app_wins OR scored.spread >= make_interval(hours => ${MIN_LOG_SPREAD_HOURS}::int))
        AND exposure.days >= ${MIN_EXPOSURE_DAYS}
        AND NOT ${newClimbCondition({ publishedAt: sql`climb.published_at`, createdAt: sql`climb.created_at` }, today)}
    )
    SELECT board_type AS "boardType", layout_id AS "layoutId", ${window.days}::int AS "windowDays",
      climb_uuid AS "climbUuid", climbers::int AS climbers, round(expected::numeric, 2)::float8 AS expected,
      CASE WHEN app_wins THEN 'app' ELSE 'boardsesh' END AS source,
      sends::int AS sends, days::int AS days, top_angle AS "topAngle", active_climbs::int AS "activeClimbs"
    FROM judged
    WHERE climbers >= ${MIN_RATIO} * (expected + 0.5)
      AND climbers - expected >= ${MIN_EXTRA_CLIMBERS}`;

  return rowsOf<RisingClimbRow>(await db.execute(statement));
}
