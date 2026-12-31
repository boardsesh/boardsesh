import { and, eq, inArray, isNull, not, or, sql, type SQL } from 'drizzle-orm';
import { boardseshTicks, userBoards } from '@boardsesh/db/schema';
import { anonymousOnBoardCondition, approvedFollowerCondition, boardGymListedCondition } from '@boardsesh/db/queries';
import { BOARD_CONFIG_PRESENCE_SLUG_PREFIX, SYSTEM_BOARD_OWNER_ID } from '../board-presence/shared';
import { publicBetaOnTick } from '../shared/beta-privacy';
import { tickDay } from '../ticks/profile-summary/tick-facts';
import { gymBoardListingConditions } from './gym-discovery-filters';

type TickTable = typeof boardseshTicks;

export const hasClimberNote = (ticks: TickTable) => sql`${ticks.comment} ~ '\\S'`;

// A fallback config board has no evidence of place. Use the same native
// attributions as Gym Today, for both the log and the viewer's visits.
function verifiedVisit(ticks: TickTable) {
  return and(
    eq(ticks.origin, 'native'),
    inArray(ticks.reportingAttribution, ['uuid', 'presence', 'session', 'edit']),
    eq(ticks.reportingBoardId, ticks.boardId),
    sql`${ticks.climbedAt} <= (now() AT TIME ZONE 'UTC')`,
  )!;
}

// A gym merger preserves the place. Moving a board to a different gym does
// not. Follow the old gym towards its survivor for at most ten generations,
// as readReportingGymIds does in the other direction.
function sameGym(ticks: TickTable) {
  return sql`(${ticks.reportingGymId} IS NOT DISTINCT FROM ${userBoards.gymId} OR
    (${ticks.reportingGymId} IS NOT NULL AND ${userBoards.gymId} IS NOT NULL AND EXISTS (
      WITH RECURSIVE path AS (
        SELECT id, merged_into_gym_id, deleted_at, 1 AS depth FROM gyms WHERE id = ${ticks.reportingGymId}
        UNION ALL
        SELECT g.id, g.merged_into_gym_id, g.deleted_at, path.depth + 1
        FROM path JOIN gyms g ON g.id = path.merged_into_gym_id
        WHERE path.deleted_at IS NOT NULL AND path.depth < 10
      ) SELECT 1 FROM path WHERE id = ${userBoards.gymId}
    )))`;
}

function regularAtLog(ticks: TickTable, viewerId: string) {
  const board = userBoards;
  const visibleBoard = and(
    ...gymBoardListingConditions(viewerId),
    isNull(board.mergedIntoBoardUuid),
    boardGymListedCondition(board.gymId),
    sql`NOT (${board.ownerId} = ${SYSTEM_BOARD_OWNER_ID}
      AND starts_with(${board.slug}, ${BOARD_CONFIG_PRESENCE_SLUG_PREFIX}))`,
  );
  // At a gym, days on different boards count together. Else match the
  // physical board only. This set depends on the reader alone.
  const spot = sql`COALESCE('gym:' || ${board.gymId}, 'board:' || ${board.id})`;
  const mine = boardseshTicks;
  const regularSpots = sql`SELECT ${spot}
    FROM ${mine}
    JOIN ${board} ON ${board.id} = ${mine.boardId} AND ${board.boardType} = ${mine.boardType}
    WHERE ${mine.userId} = ${viewerId} AND ${verifiedVisit(mine)} AND ${visibleBoard} AND ${sameGym(mine)}
    GROUP BY ${spot}
    HAVING count(DISTINCT ${tickDay}) >= 3`;

  return and(
    verifiedVisit(ticks),
    not(anonymousOnBoardCondition(ticks.userId, ticks.boardId, viewerId)),
    sql`EXISTS (
      SELECT 1 FROM ${board}
      WHERE ${board.id} = ${ticks.boardId} AND ${board.boardType} = ${ticks.boardType}
        AND ${visibleBoard} AND ${sameGym(ticks)}
        AND ${spot} = ANY(ARRAY(${regularSpots}))
    )`,
  )!;
}

/**
 * Additional relevance only. The usual account, tick, wall and climb rules
 * in climbLogConditions still have to pass on every path, including counts.
 */
export function relevantClimbLog(
  ticks: TickTable,
  viewerId: string,
  sharedSends: ReadonlyMap<string, number> | undefined,
  likeMe: boolean,
  showHosted: boolean,
): SQL {
  const matched = sharedSends?.size
    ? sql`${ticks.userId} IN (SELECT jsonb_object_keys(${JSON.stringify(Object.fromEntries(sharedSends))}::jsonb))`
    : sql`false`;
  if (likeMe) {
    return matched;
  }
  return or(
    eq(ticks.userId, viewerId),
    hasClimberNote(ticks),
    approvedFollowerCondition(ticks.userId, viewerId),
    matched,
    regularAtLog(ticks, viewerId),
    publicBetaOnTick(ticks, viewerId, showHosted),
  )!;
}
