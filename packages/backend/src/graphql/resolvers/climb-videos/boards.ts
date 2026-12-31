import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
  climbVideoBoardLostCondition,
  climbVideoBoardOpenCondition,
  climbVideoBoardShownCondition,
  climbVideoBoardVisibleCondition,
} from '@boardsesh/db/queries';
import {
  boardClimbs,
  boardseshTicks as ticks,
  boardSessionParticipants as participants,
  boardSessions as sessions,
  gyms,
  hostedBetaVideos as videos,
  userBoardActivity,
  userBoards,
  type HostedBetaRow,
} from '@boardsesh/db/schema';
import type { ClimbVideo, ClimbVideoBoard, ClimbVideoBoardChoices } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { lockActiveBoardForWrite } from '../../../services/board-reference-lock';
import { openableClimbCondition, type ClimbTarget } from '../../../services/hosted-beta/admission';
import { climbNames } from '../../../services/hosted-beta/logs';
import { resourceAccessCondition } from '../../../services/privacy';
import { findReachableActiveBoardByUuid } from '../board-presence/shared';
import { myBoardsMembershipCondition } from '../social/my-boards-membership';
import { climbSetupFields, describeWallSize, sizesThatFit, usedMostFirst } from './wall-sizes';

const MAX_BOARDS = 50;
const MAX_SESSIONS = 50;
/** As long as the app offers Add video on a log. */
const LOGGED_LATELY_MS = 7 * 24 * 60 * 60 * 1000;
export const NO_BOARDS: ClimbVideoBoardChoices = { boards: [], loggedOnUuid: null, wallSizes: null };

const boardFields = (climberId: SQL) => ({
  uuid: userBoards.uuid,
  name: userBoards.name,
  gymUuid: gyms.uuid,
  gymName: gyms.name,
  isShown: climbVideoBoardShownCondition(climberId),
  isOpen: climbVideoBoardOpenCondition(),
});
type BoardRow = Omit<ClimbVideoBoard, 'seenBy' | 'wallSize'> & { isShown: boolean; isOpen: boolean };

/** Who sees the name is for its climber to know, and nobody else. */
function describeBoard({ uuid, name, gymUuid, gymName, isShown, isOpen }: BoardRow, isOwn: boolean): ClimbVideoBoard {
  if (!isShown) {
    // Nobody else gets the gym either, so its climber is not shown one.
    return { uuid, name, gymUuid: null, gymName: null, seenBy: isOwn ? 'NOBODY' : null };
  }
  const seenBy = isOpen ? 'EVERYONE' : 'WITH_ACCESS';
  return { uuid, name, gymUuid, gymName, seenBy: isOwn ? seenBy : null };
}

export type BoardOnVideo = Pick<ClimbVideo, 'board' | 'namesLostBoard'>;

/** What this viewer may know of the boards, by the id of the video. One query for all of them, or none. */
export async function boardsOnVideos(rows: { video: HostedBetaRow }[], viewerId: string | null) {
  const videoIds = rows.filter(({ video }) => video.boardId !== null).map(({ video }) => video.id);
  if (videoIds.length === 0) {
    return new Map<string, BoardOnVideo>();
  }
  const found = await db
    .select({
      videoId: videos.id,
      climberId: videos.userId,
      isLost: climbVideoBoardLostCondition(viewerId),
      ...boardFields(sql`${videos.userId}`),
    })
    .from(videos)
    .innerJoin(userBoards, eq(userBoards.id, videos.boardId))
    .leftJoin(gyms, eq(gyms.id, userBoards.gymId))
    .where(
      and(
        inArray(videos.id, videoIds),
        or(climbVideoBoardVisibleCondition(viewerId), climbVideoBoardLostCondition(viewerId)),
      ),
    );
  return new Map(
    found.map(({ videoId, climberId, isLost, ...board }): [string, BoardOnVideo] => [
      videoId,
      { board: isLost ? null : describeBoard(board, climberId === viewerId), namesLostBoard: isLost },
    ]),
  );
}

const setupOf = ({ boardName, climbUuid }: ClimbTarget, condition?: SQL) =>
  db
    .select(climbSetupFields)
    .from(boardClimbs)
    .where(and(eq(boardClimbs.boardType, boardName), eq(boardClimbs.uuid, climbUuid), condition));

/**
 * The id of a board that a video of this climb can name, or null: it has the climb's
 * type and layout, and this climber may use it. A board that was merged away counts as
 * the one that stayed. Whatever is wrong with it, that is no reason to refuse a video.
 */
export async function findFittingBoard(
  boardUuid: string | null | undefined,
  climb: ClimbTarget,
  userId: string,
): Promise<number | null> {
  if (!boardUuid) {
    return null;
  }
  const [board, [onClimb]] = await Promise.all([findReachableActiveBoardByUuid(userId, boardUuid), setupOf(climb)]);
  const fits = board && onClimb && board.boardType === climb.boardName && board.layoutId === onClimb.layoutId;
  return fits ? board.id : null;
}

/** Keeps the board as it is until the video names it. Null when it went away a moment ago. */
export async function holdBoard(tx: DbTransaction, boardId: number | null): Promise<number | null> {
  return boardId === null ? null : ((await lockActiveBoardForWrite(tx, { id: boardId }))?.id ?? null);
}

/**
 * The board of this log, when it is the climber's own and of this climb, also under a uuid that the climb was merged
 * with. Null says nothing about a log of somebody else. It reads one row, by the unique index on `uuid`.
 */
async function loggedOnBoard(
  tickUuid: string | null,
  { boardName, climbUuid }: ClimbTarget,
  userId: string,
): Promise<number | null> {
  if (tickUuid === null) {
    return null;
  }
  const [log] = await db
    .select({ boardId: ticks.boardId })
    .from(ticks)
    .where(
      and(
        eq(ticks.uuid, tickUuid),
        eq(ticks.userId, userId),
        eq(ticks.boardType, boardName),
        sql`${ticks.climbUuid} = ANY(${climbNames(sql`${boardName}::text`, sql`${climbUuid}::text`)})`,
      ),
    );
  return log?.boardId ?? null;
}

/** The board of the climber's newest log of the past week on this climb. */
async function loggedLatelyOn({ boardName, climbUuid }: ClimbTarget, userId: string): Promise<number | null> {
  const since = new Date(Date.now() - LOGGED_LATELY_MS).toISOString();
  const [newest] = await db
    .select({ boardId: ticks.boardId })
    .from(ticks)
    .where(
      and(
        eq(ticks.userId, userId),
        eq(ticks.boardType, boardName),
        eq(ticks.climbUuid, climbUuid),
        gte(ticks.climbedAt, since),
      ),
    )
    .orderBy(desc(ticks.climbedAt), desc(ticks.id))
    .limit(1);
  return newest?.boardId ?? null;
}

/** The last boards of this layout that the climber opened or pinned, followed or not. */
async function openedBoards({ boardName }: ClimbTarget, layoutId: number, userId: string): Promise<number[]> {
  const opened = await db
    .select({ id: userBoards.id })
    .from(userBoardActivity)
    .innerJoin(userBoards, eq(userBoards.uuid, userBoardActivity.boardUuid))
    .where(
      and(
        eq(userBoardActivity.userId, userId),
        or(isNotNull(userBoardActivity.lastUsedAt), isNotNull(userBoardActivity.pinnedAt)),
        eq(userBoards.boardType, boardName),
        eq(userBoards.layoutId, layoutId),
        isNull(userBoards.deletedAt),
      ),
    )
    .orderBy(sql`${userBoardActivity.lastUsedAt} DESC NULLS LAST`, userBoards.id)
    .limit(MAX_BOARDS);
  return opened.map(({ id }) => id);
}

/**
 * The boards of the last sessions they joined. Being in a session is not having the link of its
 * board, so an unlisted one is only there when it comes from somewhere else too.
 */
async function sessionBoards({ boardName }: ClimbTarget, layoutId: number, userId: string): Promise<number[]> {
  // Before the joins: each session is a page to read, and some climbers have hundreds.
  const lastJoined = db
    .select({ sessionId: participants.sessionId })
    .from(participants)
    .where(eq(participants.userId, userId))
    .orderBy(desc(participants.joinedAt), participants.sessionId)
    .limit(MAX_SESSIONS)
    .as('last_joined');
  const joined = await db
    .selectDistinct({ id: userBoards.id })
    .from(lastJoined)
    .innerJoin(sessions, eq(sessions.id, lastJoined.sessionId))
    .innerJoin(userBoards, eq(userBoards.id, sessions.boardId))
    .where(
      and(
        eq(userBoards.boardType, boardName),
        eq(userBoards.layoutId, layoutId),
        isNull(userBoards.deletedAt),
        resourceAccessCondition('board', userBoards.uuid, userId, { allowUnlistedLink: false }),
      ),
    );
  return joined.map(({ id }) => id);
}

/**
 * Which of the boards that the app names is on a video of theirs on this climb now. "Change board"
 * always names it. It reads the climber's videos on the climb, by `hosted_beta_videos_owner_idx`.
 */
async function boardsOnOwnVideo({ boardName, climbUuid }: ClimbTarget, named: string[], userId: string) {
  if (named.length === 0) {
    return [];
  }
  const current = await db
    .select({ id: userBoards.id })
    .from(videos)
    .innerJoin(userBoards, eq(userBoards.id, videos.boardId))
    .where(
      and(
        eq(videos.userId, userId),
        eq(videos.boardName, boardName),
        eq(videos.climbUuid, climbUuid),
        inArray(userBoards.uuid, named),
      ),
    );
  return current.map(({ id }) => id);
}

type AlsoFitting = { alsoBoardUuids: string[]; tickUuid: string | null };

/** What the climber can pick from for a video of this climb. `tickUuid` is the log that the video is for. */
export async function listFittingBoards(
  climb: ClimbTarget,
  { alsoBoardUuids, tickUuid }: AlsoFitting,
  userId: string,
): Promise<ClimbVideoBoardChoices> {
  const [onClimb] = await setupOf(climb, openableClimbCondition(userId));
  if (!onClimb) {
    return NO_BOARDS;
  }
  const { layoutId, compatibleSizeIds } = onClimb;
  const [isTheirs, opened, inSessions, onVideo, ...logged] = await Promise.all([
    myBoardsMembershipCondition(userId),
    openedBoards(climb, layoutId, userId),
    sessionBoards(climb, layoutId, userId),
    boardsOnOwnVideo(climb, alsoBoardUuids, userId),
    loggedOnBoard(tickUuid, climb, userId),
    loggedLatelyOn(climb, userId),
  ]);
  /** The board of that log goes first. */
  const loggedOn = logged.filter((id) => id !== null);
  const isNamed = or(inArray(userBoards.uuid, alsoBoardUuids), inArray(userBoards.id, loggedOn));
  const isListed = or(isTheirs, isNamed, inArray(userBoards.id, [...opened, ...inSessions]));
  // A climb that was never measured fits on every size. What a video says already stays to pick from.
  const fitsSize = compatibleSizeIds?.length
    ? or(inArray(userBoards.sizeId, compatibleSizeIds), inArray(userBoards.id, onVideo))
    : undefined;
  const lastUsedFirst = sql`${userBoardActivity.lastUsedAt} DESC NULLS LAST, ${userBoards.name}, ${userBoards.id}`;
  const listed = await db
    .select({
      id: userBoards.id,
      sizeId: userBoards.sizeId,
      place: sql<number>`(ROW_NUMBER() OVER (ORDER BY ${lastUsedFirst}))::int`,
      ...boardFields(sql`${userId}::text`),
    })
    .from(userBoards)
    .leftJoin(gyms, eq(gyms.id, userBoards.gymId))
    .leftJoin(
      userBoardActivity,
      and(eq(userBoardActivity.boardUuid, userBoards.uuid), eq(userBoardActivity.userId, userId)),
    )
    .where(
      and(
        isListed,
        isNull(userBoards.deletedAt),
        eq(userBoards.boardType, climb.boardName),
        eq(userBoards.layoutId, layoutId),
        fitsSize,
        resourceAccessCondition('board', userBoards.uuid, userId),
      ),
    )
    // What they logged it on, and what the app names, is never one of those that the limit leaves out.
    .orderBy(...(loggedOn.length + alsoBoardUuids.length > 0 ? [sql`(${isNamed}) DESC`] : []), lastUsedFirst)
    .limit(MAX_BOARDS);
  const found = [...listed].sort((left, right) => left.place - right.place);
  // One that they may not use any more is not among those found.
  const [guess] = loggedOn.flatMap((boardId) => found.filter(({ id }) => id === boardId));
  const sizes = sizesThatFit(climb.boardName, onClimb);
  return {
    boards: found.map((board) => ({
      ...describeBoard(board, true),
      wallSize: describeWallSize(climb.boardName, layoutId, board.sizeId),
    })),
    loggedOnUuid: guess?.uuid ?? null,
    wallSizes: sizes.length > 0 ? await usedMostFirst(sizes, found, userId) : null,
  };
}
