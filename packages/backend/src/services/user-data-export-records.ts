import { and, asc, count, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { executeFirstRow, type DbInstance } from '@boardsesh/db/client';
import { climbVideoWatches, hostedBetaVideos, offlineWriteDeliveries, userBoardLevels } from '@boardsesh/db/schema';
import type { BoardName } from '@boardsesh/shared-schema';
import type { ArchiveDelivery, ArchiveVideoWatches } from './user-data-export-archive-types';

export async function readBoardLevels(database: DbInstance, userId: string, boardType: BoardName, limit: number) {
  // A worker can start before migration 0416. Missing grants must still fail the export.
  const table = await executeFirstRow<{ present: boolean }>(
    database,
    sql`SELECT to_regclass('public.user_board_levels') IS NOT NULL AS present`,
  );
  if (!table?.present) {
    return undefined;
  }

  const picks = await database
    .select({
      layoutId: userBoardLevels.layoutId,
      minDifficultyId: userBoardLevels.minDifficultyId,
      maxDifficultyId: userBoardLevels.maxDifficultyId,
      updatedAt: userBoardLevels.updatedAt,
    })
    .from(userBoardLevels)
    .where(and(eq(userBoardLevels.userId, userId), eq(userBoardLevels.boardType, boardType)))
    .orderBy(asc(userBoardLevels.layoutId))
    .limit(limit);
  return picks.map((pick) => ({ ...pick, boardType, updatedAt: pick.updatedAt.toISOString() }));
}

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
 * Whether the migration has created the table: a new worker can start before it has run,
 * and every export would fail until then. Like `climbLaterTableExists`, it doesn't look
 * at what the login may read, so a grant that is missing still fails out loud.
 */
export async function videoWatchesTableExists(database: DbInstance): Promise<boolean> {
  const table = await executeFirstRow<{ present: boolean }>(
    database,
    sql`SELECT to_regclass('public.climb_video_watches') IS NOT NULL AS present`,
  );
  return table?.present === true;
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
