import { and, desc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import {
  climbVideoListedCondition,
  climbVideoOfferedCondition,
  climbVideoWatchableCondition,
  getGradeLabel,
  notBlockedCondition,
  userActivityVisibilityCondition,
} from '@boardsesh/db/queries';
import { boardClimbs, boardClimbStats, hostedBetaVideos as videos, userProfiles, users } from '@boardsesh/db/schema';
import type { ClimbVideo, ClimbVideoClimber } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { openableClimbCondition } from '../../../services/hosted-beta/admission';
import { onVideo, threadsOf } from '../../../services/hosted-beta/log-thread';
import { signPlayback } from '../../../services/hosted-beta/playback-links';
import { describeRemoval } from '../../../services/hosted-beta/take-down';
import { NO_TOTALS, totalsOf, type ThreadTotals } from '../../../services/hosted-beta/thread-totals';
import { placeKey } from '../shared/social-places';
import { consensusDifficultyExpr } from '../shared/sql-expressions';
import { boardsOnVideos, type BoardOnVideo } from './boards';
import { linksOfVideos } from './links';
import { logsOfVideos } from './logs';

type Page = {
  limit: number;
  offset?: number;
  hasPosters?: boolean;
  /** For a caller who counted the conversations already, as `videoTotals` gives them. */
  totals?: ReadonlyMap<string, ThreadTotals>;
  /** For an answer whose callers ask for `linksElsewhere`. It is empty in the others. */
  withLinks?: boolean;
  /** With those that wait for this viewer's yes. For one video by its id, never for a list that others are on. */
  withOffered?: boolean;
};

/** What `describeClimber` wants of an account. Join `users` and, if they have one, `userProfiles`. */
export const accountFields = {
  id: users.id,
  name: users.name,
  image: users.image,
  displayName: userProfiles.displayName,
  avatarUrl: userProfiles.avatarUrl,
};

/**
 * Videos with everything that a ClimbVideo says. Add the WHERE. Without
 * `opensClimb` the name, the layout and the grade of the climb are always there.
 */
export function selectVideos(isWatchable: SQL<boolean>, viewerId: string | null, opensClimb?: SQL) {
  return (
    db
      .select({
        video: videos,
        isWatchable,
        climbName: boardClimbs.name,
        layoutId: boardClimbs.layoutId,
        difficulty: consensusDifficultyExpr,
        climber: accountFields,
      })
      .from(videos)
      .innerJoin(users, eq(users.id, videos.userId))
      .leftJoin(userProfiles, eq(userProfiles.userId, videos.userId))
      // Only somebody's own video can be on a climb they may not open. Then the
      // name, the layout and the grade stay out.
      .leftJoin(
        boardClimbs,
        and(eq(boardClimbs.uuid, videos.climbUuid), eq(boardClimbs.boardType, videos.boardName), opensClimb),
      )
      .leftJoin(
        boardClimbStats,
        and(
          eq(boardClimbStats.climbUuid, boardClimbs.uuid),
          eq(boardClimbStats.boardType, boardClimbs.boardType),
          eq(boardClimbStats.angle, videos.angle),
        ),
      )
  );
}

type VideoRow = Awaited<ReturnType<typeof selectVideos>>[number];
type NamedAccount = Pick<VideoRow['climber'], 'id' | 'name' | 'image' | 'displayName' | 'avatarUrl'>;

export const describeClimber = ({ id, name, image, displayName, avatarUrl }: NamedAccount): ClimbVideoClimber => ({
  id,
  displayName: displayName || name || null,
  avatarUrl: avatarUrl || image || null,
});

type OtherClimber = Pick<ClimbVideo, 'waitingFor' | 'filmedBy'>;

/**
 * The other one on a video that somebody filmed of a friend, by the id of the video: whose
 * yes it waits for, or who filmed it. The second only for a viewer who may know who that is,
 * as anywhere their name is on something they did. The climber in it always may, unless one
 * of the two blocks the other. An admin with a report to answer always may. One query for
 * all of them, or none.
 */
export async function othersOnVideos(rows: { video: VideoRow['video'] }[], viewer: { id: string | null } | 'admin') {
  const videoIds = rows.filter(({ video }) => video.forUserId ?? video.filmedById).map(({ video }) => video.id);
  if (videoIds.length === 0) {
    return new Map<string, OtherClimber>();
  }
  const isWaiting = isNotNull(videos.awaitingSince);
  const mayKnow = (viewerId: string | null) =>
    and(
      notBlockedCondition(users.id, viewerId),
      or(
        isWaiting,
        viewerId === null ? undefined : eq(videos.userId, viewerId),
        userActivityVisibilityCondition(users.id, viewerId),
      ),
    );
  const found = await db
    .select({ videoId: videos.id, isWaiting: sql<boolean>`${isWaiting}`, climber: accountFields })
    .from(videos)
    .innerJoin(users, sql`${users.id} = CASE WHEN ${isWaiting} THEN ${videos.forUserId} ELSE ${videos.filmedById} END`)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(and(inArray(videos.id, videoIds), viewer === 'admin' ? undefined : mayKnow(viewer.id)));
  return new Map(
    found.map(({ videoId, isWaiting: waits, climber }): [string, OtherClimber] => {
      const other = describeClimber(climber);
      return [videoId, waits ? { waitingFor: other, filmedBy: null } : { waitingFor: null, filmedBy: other }];
    }),
  );
}

/** Also says why a video is hidden. Only its climber and the admins' queue ever get to a row like that. */
export function describeVideo(
  { video, isWatchable, climbName, layoutId, difficulty, climber }: VideoRow,
  viewerId: string | null,
  onBoard: BoardOnVideo | undefined,
  { upvotes, viewerLiked, commentCount }: ThreadTotals = NO_TOTALS,
  logUuid: string | null = null,
  linksElsewhere: string[] = [],
): ClimbVideo {
  return {
    id: video.id,
    boardName: video.boardName,
    climbUuid: video.climbUuid,
    climbName,
    layoutId,
    difficulty: getGradeLabel(difficulty, video.boardName) || null,
    angle: video.angle,
    isMirror: video.isMirror,
    state: video.status,
    failure: video.status === 'FAILED' ? video.failureReason : null,
    isMine: climber.id === viewerId,
    climber: describeClimber(climber),
    waitingFor: null,
    filmedBy: null,
    postedAt: (video.postedAt ?? video.createdAt).toISOString(),
    durationMs: video.durationMs,
    width: video.width,
    height: video.height,
    hasAudio: video.hasAudio,
    posterUrl: isWatchable ? signPlayback(video).smallPosterUrl : null,
    board: onBoard?.board ?? null,
    namesLostBoard: onBoard?.namesLostBoard ?? false,
    likeCount: upvotes,
    viewerLiked,
    commentCount,
    logUuid,
    linksElsewhere,
    ...describeRemoval(video),
  };
}

/**
 * The likes and comments of these videos for this viewer, by `placeKey`, with those of the
 * logs they are on. A video whose thread is closed isn't in it: a hidden one, for its own
 * climber too.
 */
export async function videoTotals(videoIds: string[], viewerId: string | null) {
  return totalsOf(await threadsOf(videoIds.map(onVideo), viewerId), viewerId);
}

/**
 * The videos in `scope` that this viewer may know about, without the Worker. One query,
 * one more each for the boards, the logs, the links and the friends, and a few for the likes and comments of all of them.
 */
export async function listVideos(
  viewerId: string | null,
  scope: SQL | undefined,
  { limit, offset = 0, hasPosters = true, totals: counted, withLinks = false, withOffered = false }: Page,
): Promise<ClimbVideo[]> {
  const isOffered = withOffered ? climbVideoOfferedCondition(viewerId) : sql<boolean>`false`;
  const isWatchable = hasPosters
    ? sql<boolean>`(${climbVideoWatchableCondition(viewerId)} OR ${isOffered})`
    : sql<boolean>`false`;
  const rows = await selectVideos(isWatchable, viewerId, openableClimbCondition(viewerId))
    .where(and(scope, or(climbVideoListedCondition(viewerId), isOffered)))
    // Whatever is not ready is the viewer's own. The id makes the order total, so
    // pages neither repeat nor skip two videos posted in the same moment.
    .orderBy(sql`${videos.status} = 'READY'`, desc(videos.postedAt), desc(videos.id))
    .limit(limit)
    .offset(offset);
  const watchable = rows.flatMap(({ video, isWatchable }) => (isWatchable ? [video.id] : []));
  // The climber still watches one that is hidden, but on the climb it is gone. One that waits
  // for a friend's yes isn't there yet.
  const onClimb = rows.flatMap(({ video, isWatchable }) =>
    isWatchable && !video.hiddenAt && !video.awaitingSince ? [video] : [],
  );
  const [boards, totals, logs, links, others] = await Promise.all([
    boardsOnVideos(rows, viewerId),
    counted ?? videoTotals(watchable, viewerId),
    logsOfVideos(rows, viewerId),
    linksOfVideos(withLinks ? onClimb : [], viewerId),
    othersOnVideos(rows, { id: viewerId }),
  ]);
  return rows.map((row) => {
    const { id } = row.video;
    const total = totals.get(placeKey(onVideo(id)));
    return {
      ...describeVideo(row, viewerId, boards.get(id), total, logs.get(id), links.get(id)),
      ...others.get(id),
    };
  });
}
