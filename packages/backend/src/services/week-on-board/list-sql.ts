import { and, eq, inArray, not, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import {
  followedAuthorListCondition,
  followedAuthorListsAreEmpty,
  NEW_CLIMB_DAYS,
  newClimbCondition,
  notBlockedCondition,
  playlistBoardScopeConditions,
  publicClimbCondition,
  trendingRowReadyCondition,
  unavailableCatalogClimbCondition,
  type BoardTarget,
  type FollowedAuthorLists,
} from '@boardsesh/db/queries';
import {
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardClimbStats,
  boardClimbTrending,
  boardClimbTrendingRuns,
  boardseshTicks,
} from '@boardsesh/db/schema';
import type { DifficultyBand } from '../board-level/level-rules';
import { MAX_CLIMBS_AT_BEST, MIN_CLIMBS_PER_STEP, NEW_MIN_ASCENTS, type WeekGrades } from './rules';

/**
 * The statements behind Trending and New on a board. Raw SQL because each list is
 * one statement of several CTEs: which step has enough climbs, how many it holds,
 * and one page of it.
 */

/** The most climbs one New list can hold, in the cache and in a statement. */
const MAX_NEW_CLIMBS = 1000;

export type ListPage = { limit: number; offset: number };

/** A new climb on a board, the same for every climber. This is what the cache holds. */
export type NewClimb = {
  climbUuid: string;
  ascents: number;
  topAngle: number;
  gradeId: number | null;
  isCrowdGrade: boolean;
  firstAscentAt: string | null;
};

/** One row of a page. `climbUuid` is null on the single row of a page past the end. */
export type ListRow = {
  step: number;
  total: number;
  climbUuid: string | null;
  countSource: 'app' | 'boardsesh';
  climbCount: number;
  usualCount: number | null;
  sends: number;
  topAngle: number;
  gradeId: number | null;
  isCrowdGrade: boolean;
  firstAscentAt: string | null;
  isProject: boolean;
  isSetterFollowed: boolean;
};

/** Climbs that fit the board and that anybody may be shown. Never a spray wall: callers have none. */
function climbOnBoard({ boardType, layoutId, sizeId, setIds, setAngleOnly, angle }: BoardTarget): SQL {
  return and(
    eq(boardClimbs.boardType, boardType),
    ...playlistBoardScopeConditions({ boardName: boardType, layoutId, sizeId, setIds: setIds ?? [] }),
    // A MoonBoard problem is graded for the angle it was set at.
    setAngleOnly ? sql`(${boardClimbs.angle} = ${angle} OR ${boardClimbs.angle} IS NULL)` : undefined,
    publicClimbCondition(boardClimbs),
    eq(boardClimbs.isHidden, false),
    not(unavailableCatalogClimbCondition()),
  )!;
}

/**
 * The climb's grade at the angle it is climbed at most: the crowd grade when it can be
 * relied on (`local_grade`, the scale a level is on), else the one it was set with.
 * BETWEEN also drops NaN.
 */
function gradeColumns(boardType: string, givenGrade: SQLWrapper): SQL {
  const difficultyIds = getBoulderGradesForBoard(boardType).map((grade) => grade.difficulty_id);
  const lowest = Math.min(...difficultyIds);
  const highest = Math.max(...difficultyIds);
  const isTrusted = sql`(${boardClimbGrades.confidence} IN ('confirmed', 'provisional')
    AND ${boardClimbGrades.localGrade} BETWEEN ${lowest} AND ${highest}) IS TRUE`;
  return sql`round((CASE WHEN ${isTrusted} THEN ${boardClimbGrades.localGrade}
      WHEN ${givenGrade} BETWEEN ${lowest} AND ${highest} THEN ${givenGrade} END)::numeric)::int AS grade_id,
    ${isTrusted} AS is_crowd_grade`;
}

const firstAscentColumn = sql`to_char(min(${boardClimbStats.faAt}), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first_ascent_at`;

function inBand(gradeId: SQL, band: DifficultyBand | null | undefined): SQL {
  return band
    ? sql`COALESCE(${gradeId} BETWEEN ${band.minDifficultyId} AND ${band.maxDifficultyId}, false)`
    : sql`false`;
}

/** Every climb the viewer logged on this board type, at any angle, and whether they sent it. */
function viewerLogsSql(viewerId: string, boardType: string): SQL {
  const loggedClimb = sql`COALESCE(${boardClimbAliases.canonicalUuid}, ${boardseshTicks.climbUuid})`;
  return sql`viewer_logs AS MATERIALIZED (
    SELECT ${loggedClimb} AS climb_uuid, bool_or(${inArray(boardseshTicks.status, ['flash', 'send'])}) AS is_sent
    FROM ${boardseshTicks}
    LEFT JOIN ${boardClimbAliases} ON ${boardClimbAliases.boardType} = ${boardseshTicks.boardType}
      AND ${boardClimbAliases.aliasUuid} = ${boardseshTicks.climbUuid}
    WHERE ${boardseshTicks.userId} = ${viewerId} AND ${boardseshTicks.boardType} = ${boardType}
    GROUP BY 1
  )`;
}

/** The climb is by somebody the viewer follows. A block hides that it is, never the climb. */
function followedSetterCondition(viewerId: string, authors: FollowedAuthorLists): SQL {
  return followedAuthorListsAreEmpty(authors)
    ? sql`false`
    : and(followedAuthorListCondition(authors), notBlockedCondition(boardClimbs.userId, viewerId))!;
}

/** The first step of `stepped` with enough climbs: its size, and one page of it in `order`. */
function firstFullStepSql(order: SQL, { limit, offset }: ListPage): SQL {
  return sql`chosen AS (
      SELECT step, count(*)::int AS total FROM stepped
      GROUP BY step HAVING count(*) >= ${MIN_CLIMBS_PER_STEP} ORDER BY step LIMIT 1
    ),
    page AS (
      SELECT stepped.*, row_number() OVER (ORDER BY ${order}) AS place
      FROM stepped JOIN chosen USING (step)
      ORDER BY place LIMIT ${limit} OFFSET ${offset}
    )
    SELECT chosen.step, chosen.total, page.climb_uuid AS "climbUuid", page.count_source AS "countSource",
      page.climb_count AS "climbCount", page.usual_count AS "usualCount", page.sends, page.top_angle AS "topAngle",
      page.grade_id AS "gradeId", page.is_crowd_grade AS "isCrowdGrade", page.first_ascent_at AS "firstAscentAt",
      page.is_project AS "isProject", page.is_setter_followed AS "isSetterFollowed"
    FROM chosen LEFT JOIN page ON true
    ORDER BY page.place`;
}

export type ListReader = { viewerId: string; target: BoardTarget; authors: FollowedAuthorLists; now: Date };

const utcDay = (now: Date) => now.toISOString().slice(0, 10);

/**
 * Rising climbs, at step 1 (7 days, their grades), 2 (28 days, their grades) or 3 (28
 * days, every grade). Reads nothing for a board that is not ready. Climbs the viewer
 * sent are left out, and so are climbs New has.
 */
export function trendingListSql(
  { viewerId, target, authors, now }: ListReader,
  grades: WeekGrades | null,
  page: ListPage,
): SQL {
  const { boardType, layoutId } = target;
  const trending = boardClimbTrending;
  return sql`WITH ${viewerLogsSql(viewerId, boardType)},
    rising AS MATERIALIZED (
      SELECT ${trending.windowDays} AS window_days, ${trending.climbUuid} AS climb_uuid,
        ${trending.source} AS count_source, ${trending.climbers} AS climb_count, ${trending.expected} AS usual_count,
        ${trending.sends} AS sends, ${trending.topAngle} AS top_angle, climb_stats.quality, climb_stats.first_ascent_at,
        ${gradeColumns(boardType, sql`climb_stats.given_grade`)},
        viewer_logs.climb_uuid IS NOT NULL AS is_project,
        COALESCE(${followedSetterCondition(viewerId, authors)}, false) AS is_setter_followed
      FROM ${trending}
      JOIN ${boardClimbTrendingRuns} ON ${boardClimbTrendingRuns.boardType} = ${trending.boardType}
      JOIN ${boardClimbs} ON ${boardClimbs.uuid} = ${trending.climbUuid}
      CROSS JOIN LATERAL (
        SELECT max(${boardClimbStats.displayDifficulty}) FILTER (WHERE ${boardClimbStats.angle} = ${trending.topAngle}) AS given_grade,
          max(${boardClimbStats.qualityAverage}) FILTER (WHERE ${boardClimbStats.angle} = ${trending.topAngle}) AS quality,
          ${firstAscentColumn}
        FROM ${boardClimbStats}
        WHERE ${boardClimbStats.boardType} = ${boardType} AND ${boardClimbStats.climbUuid} = ${trending.climbUuid}
      ) climb_stats
      LEFT JOIN ${boardClimbGrades} ON ${boardClimbGrades.boardType} = ${boardType}
        AND ${boardClimbGrades.climbUuid} = ${trending.climbUuid} AND ${boardClimbGrades.angle} = ${trending.topAngle}
      LEFT JOIN viewer_logs ON viewer_logs.climb_uuid = ${trending.climbUuid}
      WHERE ${trending.boardType} = ${boardType} AND ${trending.layoutId} = ${layoutId}
        AND ${inArray(trending.windowDays, [7, 28])}
        AND ${trendingRowReadyCondition(now)}
        AND ${climbOnBoard(target)}
        AND NOT ${newClimbCondition(boardClimbs, utcDay(now))}
        AND viewer_logs.is_sent IS NOT TRUE
    ),
    ranked AS (
      SELECT rising.*, ${inBand(sql`grade_id`, grades?.withStepUp)} AS is_in_grades,
        ${inBand(sql`grade_id`, grades?.best)} AND row_number() OVER (
          PARTITION BY window_days, ${inBand(sql`grade_id`, grades?.best)}
          ORDER BY climb_count - usual_count DESC, sends DESC, quality DESC NULLS LAST, climb_uuid
        ) <= ${MAX_CLIMBS_AT_BEST} AS is_at_best
      FROM rising
    ),
    stepped AS (
      SELECT ranked.*, steps.step FROM ranked
      JOIN (VALUES (1, 7, false), (2, 28, false), (3, 28, true)) AS steps (step, days, all_grades)
        ON steps.days = ranked.window_days AND (steps.all_grades OR is_in_grades OR is_at_best)
    ),
    ${firstFullStepSql(sql`climb_count - usual_count DESC, sends DESC, quality DESC NULLS LAST, climb_uuid`, page)}`;
}

/**
 * Climbs set in the last 30 days that fit the board and `band`, most ascents first.
 * The ascents come from `board_climb_stats`: the daily record of the trending job
 * misses a climb's first ones.
 */
function newClimbsSql(target: BoardTarget, band: DifficultyBand | null, now: Date, which: SQL): SQL {
  const { boardType, angle } = target;
  const mostClimbed = sql`${boardClimbStats.ascensionistCount} DESC NULLS LAST, ${boardClimbStats.displayDifficulty} IS NULL, ${boardClimbStats.angle}`;
  return sql`SELECT * FROM (
      SELECT ${boardClimbs.uuid} AS climb_uuid, climb_stats.ascents,
        COALESCE(climb_stats.top_angle, ${boardClimbs.angle}, ${angle}::int) AS top_angle,
        ${gradeColumns(boardType, sql`climb_stats.given_grade`)}, climb_stats.first_ascent_at
      FROM ${boardClimbs}
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(${boardClimbStats.ascensionistCount}), 0)::int AS ascents,
          (array_agg(${boardClimbStats.angle} ORDER BY ${mostClimbed}))[1] AS top_angle,
          (array_agg(${boardClimbStats.displayDifficulty} ORDER BY ${mostClimbed}))[1] AS given_grade,
          ${firstAscentColumn}
        FROM ${boardClimbStats}
        WHERE ${boardClimbStats.boardType} = ${boardType} AND ${boardClimbStats.climbUuid} = ${boardClimbs.uuid}
      ) climb_stats
      LEFT JOIN ${boardClimbGrades} ON ${boardClimbGrades.boardType} = ${boardType}
        AND ${boardClimbGrades.climbUuid} = ${boardClimbs.uuid} AND ${boardClimbGrades.angle} = climb_stats.top_angle
      WHERE ${climbOnBoard(target)} AND ${newClimbCondition(boardClimbs, utcDay(now))}
        -- Implied: nothing is set after we last touched its row. It lets the
        -- (board_type, updated_at) index skip the rest of the catalogue.
        AND ${boardClimbs.updatedAt} >= ${utcDay(now)}::date - ${NEW_CLIMB_DAYS + 1}::int
        AND ${which}
    ) new_climbs
    ${band ? sql`WHERE ${inBand(sql`grade_id`, band)}` : sql``}
    ORDER BY ascents DESC, climb_uuid LIMIT ${MAX_NEW_CLIMBS}`;
}

/** The half of New that is the same for every climber: what `NewClimb` holds, for the cache. */
export function newClimbsForEveryoneSql(target: BoardTarget, band: DifficultyBand | null, now: Date): SQL {
  return sql`SELECT climb_uuid AS "climbUuid", ascents, top_angle AS "topAngle", grade_id AS "gradeId",
      is_crowd_grade AS "isCrowdGrade", first_ascent_at AS "firstAscentAt"
    FROM (${newClimbsSql(target, band, now, sql`climb_stats.ascents >= ${NEW_MIN_ASCENTS}`)}) for_everyone`;
}

/**
 * New for one climber, at `step`: `forEveryone`, plus the new climbs with fewer ascents
 * by setters they follow, without the climbs they sent. Everything that can change
 * while `forEveryone` sits in the cache (hidden, unlisted, sent) is asked again here.
 */
export function newListSql(
  { viewerId, target, authors, now }: ListReader,
  step: number,
  band: DifficultyBand | null,
  forEveryone: readonly NewClimb[],
  page: ListPage,
): SQL {
  const followedSetter = followedSetterCondition(viewerId, authors);
  const bySettersTheyFollow = followedAuthorListsAreEmpty(authors)
    ? sql``
    : sql`UNION ALL SELECT * FROM (${newClimbsSql(target, band, now, followedSetter)}) followed
        WHERE followed.climb_uuid NOT IN (SELECT climb_uuid FROM for_everyone)`;
  return sql`WITH ${viewerLogsSql(viewerId, target.boardType)},
    for_everyone AS (
      SELECT "climbUuid" AS climb_uuid, ascents, "topAngle" AS top_angle, "gradeId" AS grade_id,
        "isCrowdGrade" AS is_crowd_grade, "firstAscentAt" AS first_ascent_at
      FROM jsonb_to_recordset(${JSON.stringify(forEveryone)}::jsonb) AS cached (
        "climbUuid" text, ascents int, "topAngle" int, "gradeId" int, "isCrowdGrade" boolean, "firstAscentAt" text)
    ),
    candidates AS (SELECT * FROM for_everyone ${bySettersTheyFollow}),
    stepped AS (
      SELECT ${step}::int AS step, candidates.climb_uuid, 'app' AS count_source, ascents AS climb_count,
        NULL::float8 AS usual_count, ascents AS sends, top_angle, grade_id, is_crowd_grade, first_ascent_at,
        viewer_logs.climb_uuid IS NOT NULL AS is_project,
        COALESCE(${followedSetter}, false) AS is_setter_followed
      FROM candidates
      JOIN ${boardClimbs} ON ${boardClimbs.uuid} = candidates.climb_uuid
      LEFT JOIN viewer_logs ON viewer_logs.climb_uuid = candidates.climb_uuid
      WHERE ${climbOnBoard(target)} AND ${newClimbCondition(boardClimbs, utcDay(now))}
        AND viewer_logs.is_sent IS NOT TRUE
    ),
    ${firstFullStepSql(sql`climb_count DESC, climb_uuid`, page)}`;
}
