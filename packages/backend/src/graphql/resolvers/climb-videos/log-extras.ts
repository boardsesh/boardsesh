import { and, count, desc, eq, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import { climbVideoListedCondition, climbVideoLogCondition, climbVideoOnLogCondition } from '@boardsesh/db/queries';
import { boardseshTicks as logs, hostedBetaVideos as videos } from '@boardsesh/db/schema';
import { LOG_EXTRAS_VIDEO_LIMIT, type ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideo, LogExtras } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { audiencesOfOwnLogs } from '../../../services/content-audience';
import { isReadableLog, onLog, threadsOf } from '../../../services/hosted-beta/log-thread';
import { isWatchingOn } from '../../../services/hosted-beta/switches';
import { NO_TOTALS, totalsOf } from '../../../services/hosted-beta/thread-totals';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { placeKey } from '../shared/social-places';
import { findTickMutationTwins } from '../ticks/tick-mutation-group';
import { viewerOf } from './access';
import { LogUuidsSchema } from './input';
import { listVideos } from './list';

const ASKS_A_MINUTE = 300;

/**
 * Everything the climber posted on these logs of theirs, in any state. The app says this
 * number before it deletes a log, so it also counts what is on the other logs that
 * `deleteTick` takes along.
 */
async function countOwnVideos(logUuids: string[], userId: string | null): Promise<Map<string, number>> {
  if (logUuids.length === 0 || userId === null) {
    return new Map();
  }
  const twins = await findTickMutationTwins(logUuids, userId);
  const rows = await db
    .select({ logUuid: logs.uuid, total: count() })
    .from(videos)
    .innerJoin(logs, climbVideoOnLogCondition())
    .where(and(inArray(videos.tickUuid, [...logUuids, ...[...twins.values()].flat()]), isNotNull(videos.postedAt)))
    .groupBy(logs.uuid);
  const onLogs = new Map(rows.map(({ logUuid, total }) => [logUuid, total]));
  return new Map(
    logUuids.map((logUuid) => {
      const deleted = twins.get(logUuid) ?? [logUuid];
      return [logUuid, deleted.reduce((sum, uuid) => sum + (onLogs.get(uuid) ?? 0), 0)];
    }),
  );
}

/** The ids of the newest videos on each log that a list would show this viewer, and how many there are. */
async function findNewest(logUuids: string[], viewerId: string | null) {
  const newestFirst = [desc(videos.postedAt), desc(videos.id)];
  const ranked = db
    .select({
      id: videos.id,
      logUuid: sql<string>`${logs.uuid}`.as('log_uuid'),
      place: sql<number>`row_number() OVER (PARTITION BY ${logs.uuid} ORDER BY ${sql.join(newestFirst, sql`, `)})`
        .mapWith(Number)
        .as('place'),
      total: sql<number>`count(*) OVER (PARTITION BY ${logs.uuid})`.mapWith(Number).as('total'),
    })
    .from(videos)
    .innerJoin(logs, climbVideoLogCondition(viewerId))
    .where(and(inArray(videos.tickUuid, logUuids), climbVideoListedCondition(viewerId)))
    .as('ranked');
  return db
    .select()
    .from(ranked)
    .where(lte(ranked.place, LOG_EXTRAS_VIDEO_LIMIT))
    .orderBy(ranked.logUuid, ranked.place);
}

export const logExtrasQueries = {
  // The same queries for one log and for a hundred. One that isn't there and one that
  // they can't read are left out alike.
  logExtras: async (
    _: unknown,
    { tickUuids }: { tickUuids: string[] },
    ctx: ConnectionContext,
  ): Promise<LogExtras[]> => {
    await applyRateLimit(ctx, ASKS_A_MINUTE, 'log-extras');
    const asked = validateInput(LogUuidsSchema, tickUuids);
    if (asked.length === 0) {
      return [];
    }
    const viewerId = viewerOf(ctx);
    const isMine = viewerId === null ? sql<boolean>`false` : eq(logs.userId, viewerId);
    const found = await db
      .select({ uuid: logs.uuid, isMine: isMine.mapWith(Boolean), isOpen: isReadableLog(viewerId).mapWith(Boolean) })
      .from(logs)
      // Their own also when nobody can open it any more, because the climb is gone: they
      // still have to hear about the videos on it before they delete it.
      .where(and(inArray(logs.uuid, asked), or(isMine, isReadableLog(viewerId))));
    if (found.length === 0) {
      return [];
    }
    const open = found.flatMap(({ uuid, isOpen }) => (isOpen ? [onLog(uuid)] : []));
    const uuids = found.map(({ uuid }) => uuid);
    const own = found.flatMap((log) => (log.isMine ? [log.uuid] : []));
    const [threads, ownCounts, audiences, newest] = await Promise.all([
      threadsOf(open, viewerId, { logsAreReadable: true }),
      countOwnVideos(own, viewerId),
      audiencesOfOwnLogs(own, viewerId),
      isWatchingOn() ? findNewest(uuids, viewerId) : [],
    ]);
    const totals = await totalsOf(threads, viewerId);
    // A video says what its log says. One whose thread is closed is in none of these threads.
    const totalsAt = new Map(
      [...threads].flatMap(([key, thread]) => thread.map((place) => [placeKey(place), totals.get(key) ?? NO_TOTALS])),
    );
    const listed =
      newest.length === 0
        ? []
        : await listVideos(
            viewerId,
            inArray(
              videos.id,
              newest.map(({ id }) => id),
            ),
            { limit: newest.length, totals: totalsAt },
          );
    const videoById = new Map(listed.map((video) => [video.id, video]));
    const videosByLog = new Map<string, { total: number; videos: ClimbVideo[] }>();
    for (const { id, logUuid, total } of newest) {
      const onIt = videosByLog.get(logUuid) ?? { total, videos: [] };
      onIt.videos.push(...[videoById.get(id)].filter((video) => video !== undefined));
      videosByLog.set(logUuid, onIt);
    }
    const isMineByUuid = new Map(found.map((log) => [log.uuid, log.isMine]));
    return asked.flatMap((tickUuid) => {
      const isTheirs = isMineByUuid.get(tickUuid);
      if (isTheirs === undefined) {
        return [];
      }
      const { upvotes, viewerLiked, commentCount } = totals.get(placeKey(onLog(tickUuid))) ?? NO_TOTALS;
      const onIt = videosByLog.get(tickUuid);
      return {
        tickUuid,
        likeCount: upvotes,
        viewerLiked,
        commentCount,
        videoCount: (isTheirs ? ownCounts.get(tickUuid) : onIt?.total) ?? 0,
        audience: audiences.get(tickUuid) ?? null,
        videos: onIt?.videos ?? [],
      };
    });
  },
};
