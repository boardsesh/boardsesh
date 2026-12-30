import { and, eq, inArray, isNotNull, not, sql, type SQL } from 'drizzle-orm';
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
  type SerialPlanDb,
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
import type { WeekOnBoardGradeSource } from '@boardsesh/shared-schema/generated';
import { MAX_CLIMBS_AT_BEST, MIN_CLIMBS_PER_STEP, NEW_MIN_ASCENTS, type WeekGrades } from './rules';

/**
 * The statements behind Trending and New on a board. Raw SQL because Trending is one
 * statement of several CTEs (which step has enough climbs, how many it holds, and one
 * page of it), and New reads each climb's stats in a LATERAL.
 */

export type ListPage = { limit: number; offset: number };

/** A new climb on a board, the same for every climber. This is what the cache holds. */
export type NewClimb = {
  climbUuid: string;
  ascents: number;
  topAngle: number;
  gradeId: number | null;
  gradeSource: WeekOnBoardGradeSource | null;
  firstAscentAt: string | null;
};

/** One row of a Trending page. `climbUuid` is null on the single row of a page past the end. */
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
  gradeSource: WeekOnBoardGradeSource | null;
  firstAscentAt: string | null;
  isProject: boolean;
  isSetterFollowed: boolean;
};

/** Climbs that fit the board and that anybody may be shown. Never a spray wall: callers have none. */
function climbOnBoard({ boardType, layoutId, sizeId, setIds, setAngleOnly, angle }: BoardTarget): SQL {
  // The scope helper lets a climb without known hold sets through, for playlists the climber
  // made. A list we suggest has to be sure it fits. MoonBoard imports leave the sets out.
  const needsKnownSets = boardType !== 'moonboard' && setIds !== null && setIds.length > 0;
  return and(
    eq(boardClimbs.boardType, boardType),
    ...playlistBoardScopeConditions({ boardName: boardType, layoutId, sizeId, setIds: setIds ?? [] }),
    needsKnownSets ? isNotNull(boardClimbs.requiredSetIds) : undefined,
    // A MoonBoard problem is graded for the angle it was set at.
    setAngleOnly ? sql`(${boardClimbs.angle} = ${angle} OR ${boardClimbs.angle} IS NULL)` : undefined,
    publicClimbCondition(boardClimbs),
    eq(boardClimbs.isHidden, false),
    not(unavailableCatalogClimbCondition()),
  )!;
}

/**
 * The climb's grade at the angle it is climbed at most: the crowd grade when it can be
 * relied on (`local_grade`, the scale a level is on), else the catalogue's. That one is
 * the setter's own only while nobody has climbed it at that angle: every ascent in the
 * apps can move it. BETWEEN also drops NaN.
 */
function gradeColumns(boardType: string, givenGrade: SQL, ascentsAtAngle: SQL): SQL {
  const difficultyIds = getBoulderGradesForBoard(boardType).map((grade) => grade.difficulty_id);
  const lowest = Math.min(...difficultyIds);
  const highest = Math.max(...difficultyIds);
  const isTrusted = sql`${boardClimbGrades.confidence} IN ('confirmed', 'provisional')
    AND ${boardClimbGrades.localGrade} BETWEEN ${lowest} AND ${highest}`;
  const isGiven = sql`${givenGrade} BETWEEN ${lowest} AND ${highest}`;
  return sql`round((CASE WHEN ${isTrusted} THEN ${boardClimbGrades.localGrade}
      WHEN ${isGiven} THEN ${givenGrade} END)::numeric)::int AS grade_id,
    CASE WHEN ${isTrusted} THEN 'CROWD' WHEN ${isGiven} AND COALESCE(${ascentsAtAngle}, 0) = 0 THEN 'SETTER'
      WHEN ${isGiven} THEN 'CATALOGUE' END AS grade_source`;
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
      page.grade_id AS "gradeId", page.grade_source AS "gradeSource", page.first_ascent_at AS "firstAscentAt",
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
        ${gradeColumns(boardType, sql`climb_stats.given_grade`, sql`climb_stats.ascents_at_angle`)},
        viewer_logs.climb_uuid IS NOT NULL AS is_project,
        COALESCE(${followedSetterCondition(viewerId, authors)}, false) AS is_setter_followed
      FROM ${trending}
      JOIN ${boardClimbTrendingRuns} ON ${boardClimbTrendingRuns.boardType} = ${trending.boardType}
      JOIN ${boardClimbs} ON ${boardClimbs.uuid} = ${trending.climbUuid}
      CROSS JOIN LATERAL (
        SELECT max(${boardClimbStats.displayDifficulty}) FILTER (WHERE ${boardClimbStats.angle} = ${trending.topAngle}) AS given_grade,
          max(${boardClimbStats.qualityAverage}) FILTER (WHERE ${boardClimbStats.angle} = ${trending.topAngle}) AS quality,
          max(${boardClimbStats.ascensionistCount}) FILTER (WHERE ${boardClimbStats.angle} = ${trending.topAngle}) AS ascents_at_angle,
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
 * Climbs set in the last 30 days that fit the board, and that pass `which`. The ascents
 * come from `board_climb_stats`: the daily record of the trending job misses a climb's
 * first ones.
 */
function newClimbsSql(target: BoardTarget, now: Date, which: SQL): SQL {
  const { boardType, angle } = target;
  const mostClimbed = sql`${boardClimbStats.ascensionistCount} DESC NULLS LAST, ${boardClimbStats.displayDifficulty} IS NULL, ${boardClimbStats.angle}`;
  return sql`SELECT climb_uuid AS "climbUuid", ascents, top_angle AS "topAngle", grade_id AS "gradeId",
      grade_source AS "gradeSource", first_ascent_at AS "firstAscentAt"
    FROM (
      SELECT ${boardClimbs.uuid} AS climb_uuid, climb_stats.ascents,
        COALESCE(climb_stats.top_angle, ${boardClimbs.angle}, ${angle}::int) AS top_angle,
        ${gradeColumns(boardType, sql`climb_stats.given_grade`, sql`climb_stats.ascents_at_angle`)}, climb_stats.first_ascent_at
      FROM ${boardClimbs}
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(${boardClimbStats.ascensionistCount}), 0)::int AS ascents,
          max(${boardClimbStats.ascensionistCount}) AS ascents_at_angle,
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
    ) new_climbs`;
}

/** The half of New that is the same for every climber, at every grade: what the cache holds. */
export function newClimbsForEveryoneSql(target: BoardTarget, now: Date): SQL {
  return newClimbsSql(target, now, sql`climb_stats.ascents >= ${NEW_MIN_ASCENTS}`);
}

/** The new climbs by setters the viewer follows, however few ascents. Null when they follow none. */
export function newClimbsByFollowedSettersSql({ viewerId, target, authors, now }: ListReader): SQL | null {
  return followedAuthorListsAreEmpty(authors)
    ? null
    : newClimbsSql(target, now, followedSetterCondition(viewerId, authors));
}

/**
 * Every climb the viewer logged on the board type. Not joined with the climbs: that costs
 * a lookup in `board_climbs` for each log, or a read of the whole catalogue.
 */
export function viewerLoggedClimbsSql({ viewerId, target }: ListReader): SQL {
  return sql`WITH ${viewerLogsSql(viewerId, target.boardType)}
    SELECT climb_uuid AS "climbUuid", is_sent AS "isSent" FROM viewer_logs`;
}

/** Which of `climbUuids` anybody may still be shown on the board. */
export async function climbsStillOnBoard(
  target: BoardTarget,
  climbUuids: string[],
  executor: SerialPlanDb,
): Promise<Set<string>> {
  const rows = await executor
    .select({ climbUuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(and(inArray(boardClimbs.uuid, climbUuids), climbOnBoard(target)));
  return new Set(rows.map(({ climbUuid }) => climbUuid));
}
