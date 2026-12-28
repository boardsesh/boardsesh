import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  climbVideoLogCondition,
  climbVideoWatchableCondition,
  sprayReferenceClimbExistsCondition,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';
import { boardseshTicks as logs, hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../db/after-commit';
import { db } from '../../db/client';
import { tickPrivacyCondition } from '../../graphql/resolvers/shared/activity-privacy';
import { placeKey, type SocialPlace } from '../../graphql/resolvers/shared/social-places';
import { isWatchingOpenFor } from './switches';

// A log and the videos on it have one conversation: the same likes, the same comments
// (docs/product/video-comments.md, "One conversation with the log"). Every like and comment
// stays where it was written, on the log or on one of the videos. What belongs together is
// put together here, when somebody reads it. Nothing else joins the two.

type ViewerId = string | null;
type Database = typeof db | DbTransaction;

/** A log or a video. */
export type ThreadPlace = { entityType: 'tick' | 'climb_video'; entityId: string };

export const onLog = (entityId: string): ThreadPlace => ({ entityType: 'tick', entityId });
export const onVideo = (entityId: string): ThreadPlace => ({ entityType: 'climb_video', entityId });
export const isThreadPlace = (place: SocialPlace): place is ThreadPlace =>
  place.entityType === 'tick' || place.entityType === 'climb_video';

/** The rule a log is read with by its id, the same as for its likes and comments alone. */
export const isReadableLog = (viewerId: ViewerId) => {
  const climb = { boardType: logs.boardType, climbUuid: logs.climbUuid };
  return and(
    tickPrivacyCondition(viewerId, logs, false, 'by-reference'),
    sprayReferenceVisibilityCondition(climb, viewerId),
    sprayReferenceClimbExistsCondition(climb, { authorId: logs.userId, viewerUserId: viewerId }),
  )!;
};

/**
 * Its thread is open. While it is hidden it is closed to its own climber too, and while it
 * waits for a friend's yes to whoever filmed it.
 */
const isOpenVideo = (viewerId: ViewerId) =>
  and(isNull(videos.hiddenAt), isNull(videos.awaitingSince), climbVideoWatchableCondition(viewerId))!;

const isVideoId = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

type Options = {
  /** The caller read these logs with their own rule already, so they aren't asked about again. */
  logsAreReadable?: boolean;
  /**
   * `isWatchingOpenFor` this viewer, for a caller who holds rows. Without it the answer can
   * come over the network, and everybody else would wait for that.
   */
  isWatchingOpen?: boolean;
  database?: Database;
};

/**
 * For each of these logs and videos, everywhere this viewer finds its conversation: the
 * log if they may read it, and every video on it that they can watch, didn't report and
 * that isn't hidden. The place that was asked for is always among them.
 *
 * One they can't open is not in the answer at all. That is also what comes back for one
 * that never was, so nobody learns from it that there is a log or a video.
 *
 * The same few queries however many there are.
 */
export async function threadsOf(
  places: readonly ThreadPlace[],
  viewerId: ViewerId,
  { logsAreReadable = false, isWatchingOpen, database = db }: Options = {},
): Promise<Map<string, ThreadPlace[]>> {
  const idsOf = (type: ThreadPlace['entityType']) => [
    ...new Set(places.flatMap(({ entityType, entityId }) => (entityType === type ? [entityId] : []))),
  ];
  const logIds = idsOf('tick');
  const videoIds = idsOf('climb_video').filter(isVideoId);

  const [askedVideos, readableLogs] = await Promise.all([
    videoIds.length === 0
      ? []
      : database
          .select({ id: videos.id, logUuid: logs.uuid })
          .from(videos)
          .leftJoin(logs, and(climbVideoLogCondition(viewerId), isReadableLog(viewerId)))
          .where(and(inArray(videos.id, videoIds), isOpenVideo(viewerId))),
    logIds.length === 0 || logsAreReadable
      ? logIds
      : database
          .select({ uuid: logs.uuid })
          .from(logs)
          .where(and(inArray(logs.uuid, logIds), isReadableLog(viewerId)))
          .then((rows) => rows.map(({ uuid }) => uuid)),
  ]);

  const logsWithThread = [...new Set([...readableLogs, ...askedVideos.flatMap(({ logUuid }) => logUuid ?? [])])];
  const videosOnLogs =
    logsWithThread.length === 0
      ? []
      : await database
          .select({ id: videos.id, logUuid: logs.uuid })
          .from(videos)
          .innerJoin(logs, climbVideoLogCondition(viewerId))
          .where(and(inArray(videos.tickUuid, logsWithThread), isOpenVideo(viewerId)))
          .orderBy(videos.id);

  // Asked last, and only if there is a video at all: most logs have none, and the answer
  // can come over the network.
  const hasVideos = askedVideos.length > 0 || videosOnLogs.length > 0;
  const canWatch = hasVideos && (isWatchingOpen ?? (await isWatchingOpenFor(viewerId)));
  const threads = new Map(readableLogs.map((logUuid) => [placeKey(onLog(logUuid)), [onLog(logUuid)]]));
  if (!canWatch) {
    return threads;
  }
  const videosByLog = new Map<string, ThreadPlace[]>();
  for (const { id, logUuid } of videosOnLogs) {
    videosByLog.set(logUuid, [...(videosByLog.get(logUuid) ?? []), onVideo(id)]);
  }
  for (const logUuid of readableLogs) {
    threads.get(placeKey(onLog(logUuid)))?.push(...(videosByLog.get(logUuid) ?? []));
  }
  for (const { id, logUuid } of askedVideos) {
    // Itself first: the second query can have missed one that was hidden or moved since the first.
    const others = (logUuid === null ? [] : (videosByLog.get(logUuid) ?? [])).filter(({ entityId }) => entityId !== id);
    threads.set(placeKey(onVideo(id)), [onVideo(id), ...(logUuid === null ? [] : [onLog(logUuid)]), ...others]);
  }
  return threads;
}

/** `threadsOf` for one of them. Empty when it is closed to this viewer. */
export async function threadOf(place: ThreadPlace, viewerId: ViewerId, options?: Options): Promise<ThreadPlace[]> {
  return (await threadsOf([place], viewerId, options)).get(placeKey(place)) ?? [];
}

/**
 * The conversations of these videos as they are while the video is up, by `placeKey`: with
 * the log it is on and the other videos there that aren't hidden. For the admins' queue
 * alone, because it asks nobody's rule. One query however many there are.
 */
export async function threadsForAdmins(videoIds: readonly string[]): Promise<Map<string, ThreadPlace[]>> {
  const threads = new Map(videoIds.map((id) => [placeKey(onVideo(id)), [onVideo(id)]]));
  if (videoIds.length === 0) {
    return threads;
  }
  const others = alias(videos, 'other_video');
  const rows = await db
    .select({ id: videos.id, logUuid: logs.uuid, otherId: others.id })
    .from(videos)
    // Apart where others see them apart, because the climber goes unnamed on the log.
    .innerJoin(logs, climbVideoLogCondition(null))
    .leftJoin(
      others,
      and(
        eq(others.tickUuid, logs.uuid),
        eq(others.userId, logs.userId),
        isNull(others.hiddenAt),
        isNull(others.awaitingSince),
        ne(others.id, videos.id),
      ),
    )
    .where(inArray(videos.id, [...videoIds]));
  for (const { id, logUuid, otherId } of rows) {
    const thread = threads.get(placeKey(onVideo(id)))!;
    if (thread.length === 1) {
      thread.push(onLog(logUuid));
    }
    if (otherId !== null) {
      thread.push(onVideo(otherId));
    }
  }
  return threads;
}

/**
 * Holds a log until the like or the comment on it is written, so none can land after its
 * climber deleted it with everything on it (`deleteTickSocialRows`). Take it after the
 * account and before a video. Whatever changes the log without deleting it goes on.
 */
export async function holdLog(tx: DbTransaction, logUuid: string) {
  const [log] = await tx.select({ id: logs.id }).from(logs).where(eq(logs.uuid, logUuid)).for('key share');
  if (!log) {
    throw new Error('Content not available');
  }
}

/**
 * Whether what this climber writes on a log is also read under a video. `canWatchOne` is
 * false when they reported or can't see every one of them: others still read it there.
 * Null for a log they can't read, one without a live video, and whoever has no videos at all.
 */
export async function videosUnderLog(logUuid: string, writerId: string): Promise<{ canWatchOne: boolean } | null> {
  const live = await db
    .select({ isOpen: isOpenVideo(writerId).mapWith(Boolean) })
    .from(videos)
    .innerJoin(logs, climbVideoLogCondition(writerId))
    .where(
      and(
        eq(videos.tickUuid, logUuid),
        isNotNull(videos.postedAt),
        eq(videos.status, 'READY'),
        isNull(videos.hiddenAt),
        isNull(videos.awaitingSince),
        isReadableLog(writerId),
      ),
    );
  if (live.length === 0 || !(await isWatchingOpenFor(writerId))) {
    return null;
  }
  return { canWatchOne: live.some(({ isOpen }) => isOpen) };
}
