import { sql, type SQL } from 'drizzle-orm';
import { userBoards as boards } from '../schema/app/boards';
import { gyms } from '../schema/app/gyms';
import { hostedBetaVideos as videos } from '../schema/app/hosted-beta-videos';
import { anonymousOnBoardCondition, boardIdentityVisibleCondition, resourceAccessCondition } from './privacy';

type ViewerId = string | null | undefined;

const isOwnVideo = (viewerId: ViewerId) => sql`COALESCE(${videos.userId} = ${viewerId ?? null}, false)`;

/**
 * Climbers other than `climberId` can get to see this board's name on their video,
 * as far as they have access to it. It takes a gym with a public listing, claimed or
 * not, and a location that is not hidden. A climber who stays anonymous on boards they
 * don't own never names one: the name of the board next to theirs would undo that.
 *
 * For a query on `user_boards` with `gyms` joined to it, which leaves out deleted boards itself.
 */
export function climbVideoBoardShownCondition(climberId: SQL): SQL<boolean> {
  const policy = sql`SELECT 1 FROM resource_privacy board_policy
    WHERE board_policy.kind = 'board' AND board_policy.resource_id = ${boards.uuid}`;
  const isOnlyTheOwners = sql`(EXISTS (${policy} AND board_policy.audience = 'only_me')
    OR (NOT ${boards.isPublic} AND NOT ${boards.isUnlisted} AND NOT EXISTS (${policy})))`;
  return sql<boolean>`(COALESCE(${gyms.isPublic} AND ${gyms.isListed} AND ${gyms.deletedAt} IS NULL, false)
    AND NOT ${boards.hideLocation}
    AND NOT EXISTS (${policy} AND board_policy.location_audience <> 'public')
    AND NOT ${isOnlyTheOwners}
    AND NOT ${anonymousOnBoardCondition(climberId, boards.id, null)})`;
}

/**
 * Nobody needs access to see the name of such a board, not even an account. Only then
 * may the app tell a climber that it shows: one that is unlisted, for followers or by
 * invitation passes the condition above, and most people still don't get to see it.
 */
export const climbVideoBoardOpenCondition = (): SQL<boolean> => boardIdentityVisibleCondition(boards.id, null);

/**
 * This viewer may see which board a video was filmed on. Their own video always says
 * so, for as long as they can open the board. Everybody else also has to be somebody
 * who may see the board: a private Spraywall in a public gym stays private. Both rules
 * say no to a deleted board.
 *
 * For a query on `hosted_beta_videos` with `user_boards` and `gyms` joined to it.
 */
export function climbVideoBoardVisibleCondition(viewerId: ViewerId): SQL<boolean> {
  return sql<boolean>`(
    (${isOwnVideo(viewerId)} AND ${resourceAccessCondition('board', boards.uuid, viewerId)})
    OR (${climbVideoBoardShownCondition(sql`${videos.userId}`)} AND ${boardIdentityVisibleCondition(boards.id, viewerId)}))`;
}

/**
 * The viewer's own video names a board that they can't open any more, while others may
 * still see its name. Worth telling them, without the name, so that they can take it off.
 *
 * For the same query as `climbVideoBoardVisibleCondition`.
 */
export function climbVideoBoardLostCondition(viewerId: ViewerId): SQL<boolean> {
  return sql<boolean>`(${isOwnVideo(viewerId)} AND ${boards.deletedAt} IS NULL
    AND ${climbVideoBoardShownCondition(sql`${videos.userId}`)}
    AND NOT ${resourceAccessCondition('board', boards.uuid, viewerId)})`;
}
