import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import { HOSTED_BETA_CLEANUP_QUEUE } from '@boardsesh/db/job-queue-schema';
import type { PgBoss } from 'pg-boss';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { getStatus, removeVideo } from './worker';

export const ONE_DAY = 24 * 60 * 60 * 1000;
const RETAIN_FAILED_MS = 7 * ONE_DAY;
const PROCESSING_RECHECK_MS = 60 * 60 * 1000;
type WorkerStatus = Awaited<ReturnType<typeof getStatus>>['status'];

const videoStatus: Record<WorkerStatus, HostedBetaRow['status']> = {
  uploading: 'UPLOADING',
  processing: 'PROCESSING',
  ready: 'READY',
  failed: 'FAILED',
  deleted: 'FAILED',
  missing: 'FAILED',
};

// Compare-and-set prevents a delayed poll from undoing a finish or deletion.
// If a begin request was lost in transit, the client can safely resume it.
export async function reconcileVideo(row: HostedBetaRow, status: WorkerStatus) {
  if (!row.userId || row.status === 'READY' || row.status === 'FAILED') {
    return row;
  }
  if (
    status === 'uploading' ||
    (status === 'missing' && row.status === 'UPLOADING') ||
    (status === 'processing' &&
      row.status === 'PROCESSING' &&
      row.cleanupAfter &&
      row.cleanupAfter.getTime() > Date.now())
  ) {
    return row;
  }
  const cleanupAfter =
    status === 'ready'
      ? null
      : new Date(Date.now() + (status === 'processing' ? PROCESSING_RECHECK_MS : RETAIN_FAILED_MS));
  const owned = and(eq(videos.id, row.id), eq(videos.userId, row.userId));
  const [updated] = await db
    .update(videos)
    .set({ status: videoStatus[status], cleanupAfter })
    .where(and(owned, eq(videos.status, row.status)))
    .returning();
  // Another poll may have advanced the clip already. Never expose a detached one.
  return updated ?? (await db.select().from(videos).where(owned))[0];
}

export async function refreshVideo(row: HostedBetaRow) {
  if (row.status === 'READY' || row.status === 'FAILED') {
    return row;
  }
  const { status } = await getStatus(row.id);
  return reconcileVideo(row, status);
}

// A detached owner is the durable work item. An interrupted request or an
// unavailable Worker leaves it for the next backend sweep. No user credentials
// or feature flag are required to erase an account's files.
export async function purgeDetachedVideo(id: string) {
  try {
    await removeVideo(id);
    await db.delete(videos).where(and(eq(videos.id, id), isNull(videos.userId)));
  } catch {
    logger.warn('[HostedBeta] Remote clip removal pending', { videoId: id });
  }
}

export async function runHostedBetaCleanup(now = new Date()) {
  const rows = await db
    .select()
    .from(videos)
    .where(or(isNull(videos.userId), lte(videos.cleanupAfter, now)))
    // Give every pending deletion a turn even when earlier files keep failing.
    .orderBy(sql`random()`)
    .limit(8);
  for (const row of rows) {
    if (row.userId) {
      // A response may have been lost after the Worker completed multipart or
      // began encoding. Reconcile before dropping an apparently stale upload.
      if (row.status !== 'FAILED') {
        try {
          const refreshed = await refreshVideo(row);
          if (!refreshed || refreshed.status !== 'UPLOADING') {
            continue;
          }
        } catch {
          logger.warn('[HostedBeta] Could not refresh expired upload', { videoId: row.id });
          continue;
        }
      }
      const [removed] = await db
        .update(videos)
        .set({ userId: null })
        .where(and(eq(videos.id, row.id), eq(videos.status, row.status), lte(videos.cleanupAfter, now)))
        .returning({ id: videos.id });
      if (!removed) {
        continue;
      }
    }
    await purgeDetachedVideo(row.id);
  }
}

export async function startHostedBetaCleanup(boss: PgBoss) {
  await boss.schedule(HOSTED_BETA_CLEANUP_QUEUE, '*/5 * * * *', null, { tz: 'UTC' });
  await boss.work(HOSTED_BETA_CLEANUP_QUEUE, async () => {
    await runHostedBetaCleanup();
  });
}
