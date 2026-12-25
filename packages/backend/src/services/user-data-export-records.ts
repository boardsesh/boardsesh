import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import type { DbInstance } from '@boardsesh/db/client';
import { climbVideoWatches, hostedBetaVideos, offlineWriteDeliveries } from '@boardsesh/db/schema';
import type { BoardName } from '@boardsesh/shared-schema';

export type ArchiveDelivery = {
  deliveryId: string;
  tableName: string;
  operation: string;
  queuedAt: string | null;
  clientState: string | null;
  serverAcceptedAt: string | null;
  serverRejectedAt: string | null;
  reconciledReportedAt: string | null;
};

/** One video on a climb that the climber watched. The rest is null while analytics isn't allowed. */
type ArchiveVideoWatch = {
  videoId: string;
  climbUuid: string;
  angle: number;
  firstWatchedAt: string;
  lastWatchedAt: string;
  furthestMs: number | null;
  watchedMs: number | null;
  replays: number | null;
  slowedDown: boolean | null;
  openedClimb: boolean | null;
  putOnBoard: boolean | null;
};

export type ArchiveVideoWatches = {
  /** Which videos on climbs of this board they watched. */
  videoWatches: ArchiveVideoWatch[];
  /** How many they watched before those, that didn't fit. */
  videoWatchesLeftOut: number;
};

export async function readDeliveries(database: DbInstance, userId: string, limit: number): Promise<ArchiveDelivery[]> {
  const rows = await database
    .select({
      deliveryId: offlineWriteDeliveries.deliveryId,
      tableName: offlineWriteDeliveries.tableName,
      operation: offlineWriteDeliveries.operation,
      queuedAt: offlineWriteDeliveries.queuedAt,
      clientState: offlineWriteDeliveries.clientState,
      serverAcceptedAt: offlineWriteDeliveries.serverAcceptedAt,
      serverRejectedAt: offlineWriteDeliveries.serverRejectedAt,
      reconciledReportedAt: offlineWriteDeliveries.reconciledReportedAt,
    })
    .from(offlineWriteDeliveries)
    .where(eq(offlineWriteDeliveries.userId, userId))
    .limit(limit);
  return rows.map((delivery) => ({
    ...delivery,
    queuedAt: delivery.queuedAt?.toISOString() ?? null,
    serverAcceptedAt: delivery.serverAcceptedAt?.toISOString() ?? null,
    serverRejectedAt: delivery.serverRejectedAt?.toISOString() ?? null,
    reconciledReportedAt: delivery.reconciledReportedAt?.toISOString() ?? null,
  }));
}

/**
 * The newest that fit in `room`, oldest first, and how many were left out. Without a
 * video that is being deleted, and without who posted any of them.
 */
export async function readVideoWatches(
  database: DbInstance,
  userId: string,
  boardType: BoardName,
  room: number,
): Promise<ArchiveVideoWatches> {
  const theirs = and(
    eq(climbVideoWatches.userId, userId),
    eq(hostedBetaVideos.boardName, boardType),
    isNotNull(hostedBetaVideos.userId),
  );
  const newest = await database
    .select({
      videoId: climbVideoWatches.videoId,
      climbUuid: hostedBetaVideos.climbUuid,
      angle: hostedBetaVideos.angle,
      firstWatchedAt: climbVideoWatches.firstWatchedAt,
      lastWatchedAt: climbVideoWatches.lastWatchedAt,
      furthestMs: climbVideoWatches.furthestMs,
      watchedMs: climbVideoWatches.watchedMs,
      replays: climbVideoWatches.replays,
      slowedDown: climbVideoWatches.slowedDown,
      openedClimb: climbVideoWatches.openedClimb,
      putOnBoard: climbVideoWatches.putOnBoard,
    })
    .from(climbVideoWatches)
    .innerJoin(hostedBetaVideos, eq(hostedBetaVideos.id, climbVideoWatches.videoId))
    .where(theirs)
    .orderBy(desc(climbVideoWatches.lastWatchedAt), desc(climbVideoWatches.videoId))
    .limit(room);
  const [all] =
    newest.length < room
      ? [{ total: newest.length }]
      : await database
          .select({ total: count() })
          .from(climbVideoWatches)
          .innerJoin(hostedBetaVideos, eq(hostedBetaVideos.id, climbVideoWatches.videoId))
          .where(theirs);
  return {
    videoWatches: newest.reverse().map((watch) => ({
      ...watch,
      firstWatchedAt: watch.firstWatchedAt.toISOString(),
      lastWatchedAt: watch.lastWatchedAt.toISOString(),
    })),
    // One they start to watch between the two reads must not make this less than none.
    videoWatchesLeftOut: Math.max(all.total - newest.length, 0),
  };
}
