import { and, desc, eq, inArray, isNull, notExists, or, sql, type SQL } from 'drizzle-orm';
import {
  anonymousOnBoardCondition,
  boardIdentityVisibleCondition,
  climbVideoBoardShownCondition,
  climbVideoLogCondition,
  climbVideoWatchableCondition,
  resourceAccessCondition,
} from '@boardsesh/db/queries';
import {
  boardSessions,
  boardseshTicks as logs,
  gyms,
  hostedBetaVideos as videos,
  userBoards as boards,
} from '@boardsesh/db/schema';
import type { ConnectionContext, SessionDetail } from '@boardsesh/shared-schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { isWatchingOpenFor } from '../../../services/hosted-beta/switches';
import { resolveSessionBoards } from '../../../services/session-board';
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

const gymOfBoard = async (board: SQL, mayKnow: SQL | undefined): Promise<string | null> => {
  const [found] = await db
    .select({ name: gyms.name })
    .from(boards)
    .innerJoin(gyms, eq(gyms.id, boards.gymId))
    .where(and(board, isNull(boards.deletedAt), isNull(gyms.deletedAt), mayKnow))
    .limit(1);
  return found?.name ?? null;
};

/** Everybody else's rule: the same as for the name of a board on a video (`climbVideoBoardVisibleCondition`). */
const isShownOf = (climberId: string, viewerId: string | null) =>
  and(climbVideoBoardShownCondition(sql`${climberId}::text`), boardIdentityVisibleCondition(boards.id, viewerId));

/**
 * The gym that the session was at, for who may know. Whoever climbed in it knows where they were, for as long as they can
 * open the board. For everybody else every climber has to be fine with it: one who stays anonymous on boards of others
 * keeps the gym off the page. A climber's own day can be on any number of boards, so that names none.
 */
export async function sessionDetailGymName(
  { sessionId, ownerUserId }: Pick<SessionDetail, 'sessionId' | 'ownerUserId'>,
  _: unknown,
  ctx: ConnectionContext,
): Promise<string | null> {
  const viewerId = viewerOf(ctx);
  const boardOfDay = /^daily:board:([^:]+):/.exec(sessionId)?.[1];
  if (boardOfDay) {
    return ownerUserId ? gymOfBoard(eq(boards.uuid, boardOfDay), isShownOf(ownerUserId, viewerId)) : null;
  }
  if (sessionId.startsWith('daily:')) {
    return null;
  }
  const [session] = await db
    .select({
      id: boardSessions.id,
      boardId: boardSessions.boardId,
      boardPath: boardSessions.boardPath,
      createdByUserId: boardSessions.createdByUserId,
    })
    .from(boardSessions)
    .where(eq(boardSessions.id, sessionId))
    .limit(1);
  const boardId = session && (await resolveSessionBoards([session])).get(session.id);
  if (!boardId) {
    return null;
  }
  const isInSession = eq(logs.sessionId, sessionId);
  const hasUnnamed = db
    .select({ one: sql`1` })
    .from(logs)
    .where(and(isInSession, anonymousOnBoardCondition(logs.userId, boards.id, null)));
  // Without a host there is nobody to ask for, and the climbers are asked about above.
  const isShown = and(isShownOf(session.createdByUserId ?? '', viewerId), notExists(hasUnnamed));
  if (viewerId === null) {
    return gymOfBoard(eq(boards.id, boardId), isShown);
  }
  const climbedHere =
    session.createdByUserId === viewerId
      ? sql`true`
      : sql`EXISTS (${db
          .select({ one: sql`1` })
          .from(logs)
          .where(and(isInSession, eq(logs.userId, viewerId)))})`;
  return gymOfBoard(
    eq(boards.id, boardId),
    or(isShown, and(climbedHere, resourceAccessCondition('board', boards.uuid, viewerId))),
  );
}
