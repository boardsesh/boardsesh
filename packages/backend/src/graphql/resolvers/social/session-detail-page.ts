import { and, count, desc, eq, inArray, isNotNull, isNull, notExists, sql, type SQL } from 'drizzle-orm';
import {
  anonymousOnBoardCondition,
  boardIdentityVisibleCondition,
  climbVideoBoardShownCondition,
  climbVideoLogCondition,
  climbVideoWatchableCondition,
} from '@boardsesh/db/queries';
import {
  boardSessions,
  boardseshTicks as logs,
  gyms,
  hostedBetaVideos as videos,
  sprayWalls,
  userBoards as boards,
  users,
} from '@boardsesh/db/schema';
import type { ConnectionContext, SessionDetail } from '@boardsesh/shared-schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isWatchingOpenFor } from '../../../services/hosted-beta/switches';
import { viewerOf } from '../climb-videos/access';
import { listVideos } from '../climb-videos/list';
import { tickPrivacyCondition } from '../shared/activity-privacy';

// What the session page shows on top of the session itself. Field resolvers, so a client that doesn't ask pays no query.
// The parent is what `sessionDetail` answers this viewer: the access to the session is checked by then, and a climber
// who goes unnamed on it has an opaque id there.

const VIDEO_LIMIT = 100;

type VideosOf = Pick<SessionDetail, 'participants' | 'ticks'>;

/**
 * The newest videos on the logs of this page that the viewer may watch. A video says who climbed it, so there are none
 * of a climber whom the page doesn't name. Read the primary, so a log that was closed takes its video along at once.
 */
export async function sessionDetailVideos(
  { participants, ticks }: VideosOf,
  _: unknown,
  ctx: ConnectionContext,
): Promise<ClimbVideo[]> {
  const named = participants.map(({ userId }) => userId);
  const logUuids = ticks.map(({ uuid }) => uuid);
  const viewerId = viewerOf(ctx);
  if (named.length === 0 || logUuids.length === 0 || !(await isWatchingOpenFor(viewerId))) {
    return [];
  }
  const newest = await db
    .select({ id: videos.id })
    .from(videos)
    .innerJoin(logs, climbVideoLogCondition(viewerId))
    .where(
      and(
        inArray(logs.uuid, logUuids),
        inArray(logs.userId, named),
        tickPrivacyCondition(viewerId, logs),
        climbVideoWatchableCondition(viewerId),
      ),
    )
    .orderBy(desc(videos.postedAt), desc(videos.id))
    .limit(VIDEO_LIMIT);
  if (newest.length === 0) {
    return [];
  }
  const ids = newest.map(({ id }) => id);
  return listVideos(viewerId, inArray(videos.id, ids), { limit: ids.length, withLinks: true });
}

/**
 * The board that the session itself is on. Never one that a log brought in, because anybody can put a log on a session,
 * or the one that its path names, because that name can be another board's by now.
 */
async function boardOfSession(sessionId: string): Promise<SQL | null> {
  const boardOfDay = /^daily:board:([^:]+):/.exec(sessionId)?.[1];
  if (boardOfDay) {
    return eq(boards.uuid, boardOfDay);
  }
  if (sessionId.startsWith('daily:')) {
    return null;
  }
  const [session] = await db
    .select({ boardId: boardSessions.boardId })
    .from(boardSessions)
    .where(eq(boardSessions.id, sessionId))
    .limit(1);
  return session?.boardId ? eq(boards.id, session.boardId) : null;
}

type GymOf = Pick<SessionDetail, 'sessionId' | 'ownerUserId' | 'participants'>;

/**
 * The gym that the session was at, by the rule for the board on somebody else's video: a listed gym, and a board that
 * shows its place and that the viewer may see. That goes for the climbers of the session too, as it does on their own
 * videos.
 *
 * And only on a page that names its host and every climber. Next to the gym, an unnamed one could be found: as the owner
 * of the board for one. One who stays anonymous on boards of others keeps it from the crew as well, whom the page names
 * them to. A named climber's video can still say where it was filmed, which is that climber's own choice.
 * A climber's own day can be on any number of boards, so it has no gym.
 */
export async function sessionDetailGymName(
  { sessionId, ownerUserId, participants }: GymOf,
  _: unknown,
  ctx: ConnectionContext,
): Promise<string | null> {
  if (!ownerUserId || participants.length === 0) {
    return null;
  }
  const viewerId = viewerOf(ctx);
  const onPage = [...new Set([ownerUserId, ...participants.map(({ userId }) => userId)])];
  const board = await boardOfSession(sessionId);
  if (!board) {
    return null;
  }
  // The id of an unnamed climber is nobody's.
  const named = db.select({ count: count() }).from(users).where(inArray(users.id, onPage));
  const isAnonymousToOthers = anonymousOnBoardCondition(users.id, boards.id, null);
  const anonymous = db
    .select({ one: sql`1` })
    .from(users)
    .where(and(inArray(users.id, onPage), sql`${users.id} IS DISTINCT FROM ${viewerId}`, isAnonymousToOthers));
  const hiddenWall = db
    .select({ one: sql`1` })
    .from(sprayWalls)
    .where(and(eq(sprayWalls.boardUuid, boards.uuid), isNotNull(sprayWalls.hiddenAt)));
  const [found] = await db
    .select({ name: gyms.name })
    .from(boards)
    .innerJoin(gyms, eq(gyms.id, boards.gymId))
    .where(
      and(
        board,
        isNull(boards.deletedAt),
        // About no climber in particular. All of them are asked about below.
        climbVideoBoardShownCondition(sql`NULL::text`),
        boardIdentityVisibleCondition(boards.id, viewerId),
        notExists(hiddenWall),
        notExists(anonymous),
        sql`(${named}) = ${onPage.length}`,
      ),
    )
    .limit(1);
  return found?.name ?? null;
}
