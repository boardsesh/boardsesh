import { and, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import { HOSTED_BETA_CLEANUP_QUEUE } from '@boardsesh/db/job-queue-schema';
import type { PgBoss } from 'pg-boss';
import { transactionWithAfterCommit } from '../../db/after-commit';
import { db } from '../../db/client';
import { logger } from '../../utils/logger';
import { captureBackendEvent } from '../analytics/posthog';
import { lockAccounts } from '../lock-accounts';
import { askFriend } from './friend-notices';
import { refitVideos } from './logs';
import { detachOwnVideo } from './move-thread';
import { forgetVideo } from './reports';
import { releaseTakenDownVideos, tellWorkerWhatIsHidden } from './take-down';
import { endLongWaits } from './waiting-videos';
import { workThrough } from './work-through';
import { getStatus, removeVideo } from './worker';

export const ONE_DAY = 24 * 60 * 60 * 1000;
const RETAIN_FAILED_MS = 7 * ONE_DAY;
const PROCESSING_RECHECK_MS = 60 * 60 * 1000;
const SETTLE_LIMIT = 500;
type WorkerReport = Awaited<ReturnType<typeof getStatus>>;

const videoStatus: Record<WorkerReport['status'], HostedBetaRow['status']> = {
  uploading: 'UPLOADING',
  processing: 'PROCESSING',
  ready: 'READY',
  failed: 'FAILED',
  deleted: 'FAILED',
  missing: 'FAILED',
};

// What a posted video becomes is written down with what the encoder said. An
// older backend writes the status alone, so that row is asked about once more.
function isSettled({ postedAt, status, generation, failureReason }: HostedBetaRow) {
  return postedAt ? Boolean(generation ?? failureReason) : status === 'READY' || status === 'FAILED';
}

function encoderFacts({ status, generation, media, reason }: WorkerReport): Partial<HostedBetaRow> {
  if (status === 'ready') {
    return { generation, ...media };
  }
  if (status === 'processing') {
    return {};
  }
  const known = videos.failureReason.enumValues.find((failure) => failure === reason?.toUpperCase());
  return { failureReason: known ?? 'INTERNAL' };
}

// Compare-and-set prevents a delayed poll from undoing a finish or deletion.
async function changeVideo(row: HostedBetaRow, change: Partial<HostedBetaRow>) {
  if (!row.userId) {
    return row;
  }
  const owned = and(eq(videos.id, row.id), eq(videos.userId, row.userId));
  const write = (database: Pick<typeof db, 'update'>) =>
    database
      .update(videos)
      .set(change)
      .where(and(owned, eq(videos.status, row.status)))
      .returning();
  // One that waits for a friend's yes is ready once, so they are asked once: both or neither.
  const isForFriend = row.awaitingSince !== null && Boolean(change.generation);
  const [updated] = isForFriend
    ? await transactionWithAfterCommit(async (tx) => {
        await lockAccounts(tx, [row.userId, row.forUserId]);
        const written = await write(tx);
        for (const video of written) {
          await askFriend(tx, video);
        }
        return written;
      })
    : await write(db);
  if (updated?.postedAt && change.generation) {
    // Nobody but those two sees it yet. It counts as live from the yes on.
    if (!updated.awaitingSince) {
      captureBackendEvent('Climb Video Live');
    }
  } else if (updated?.postedAt && change.failureReason) {
    captureBackendEvent('Climb Video Failed', { properties: { reason: change.failureReason } });
  }
  // Another poll may have advanced the clip already. Never expose a detached one.
  return updated ?? (await db.select().from(videos).where(owned))[0];
}

// If a begin request was lost in transit, the client can safely resume it.
export async function reconcileVideo(row: HostedBetaRow, report: WorkerReport) {
  const { status } = report;
  if (!row.userId || isSettled(row)) {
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
  return changeVideo(row, { status: videoStatus[status], cleanupAfter, ...encoderFacts(report) });
}

export async function refreshVideo(row: HostedBetaRow) {
  return isSettled(row) ? row : reconcileVideo(row, await getStatus(row.id));
}

/** Nobody finished this upload in time. */
export function isOverdue({ status, cleanupAfter }: HostedBetaRow) {
  return status === 'UPLOADING' && cleanupAfter !== null && cleanupAfter.getTime() <= Date.now();
}

/**
 * Asks the Worker how a posted video is doing and writes that down. Undefined
 * when the video is deleted.
 */
export async function settlePostedVideo(row: HostedBetaRow) {
  if (!row.userId || isSettled(row)) {
    return row;
  }
  const report = await getStatus(row.id);
  if (isOverdue(row) && ['uploading', 'missing', 'deleted'].includes(report.status)) {
    // Decide it here first. When the last part landed just now, the phone may
    // have heard that the video is being prepared, and then it stays.
    const cleanupAfter = new Date(Date.now() + RETAIN_FAILED_MS);
    const latest = await changeVideo(row, { status: 'FAILED', failureReason: 'EXPIRED', cleanupAfter });
    if (latest?.failureReason === 'EXPIRED') {
      // A late part has no use any more. If this fails, the Worker ends the upload
      // by itself, and whatever it still made goes together with the row.
      await removeVideo(row.id).catch(() => {
        logger.warn('[HostedBeta] Expired upload not removed yet', { videoId: row.id });
      });
    }
    return latest;
  }
  if (report.status === 'deleted') {
    // Taken back before this row was written.
    await removeOwnVideo(row.id, row.userId);
    return undefined;
  }
  return reconcileVideo(row, report);
}

/**
 * Detaches the video, then removes the files. Its likes and comments stay on its log.
 * False when this climber has no such video.
 */
export async function removeOwnVideo(id: string, userId: string) {
  const isDetached = await detachOwnVideo(id, userId);
  if (isDetached) {
    await purgeDetachedVideo(id);
  }
  return isDetached;
}

// A detached owner is the durable work item. An interrupted request or an
// unavailable Worker leaves it for the next backend sweep. No user credentials
// or feature flag are required to erase an account's files.
export async function purgeDetachedVideo(id: string) {
  try {
    await removeVideo(id);
    await forgetVideo(id);
  } catch {
    logger.warn('[HostedBeta] Remote clip removal pending', { videoId: id });
  }
}

// Moves every posted video on that the Worker is done with, so nobody has to
// keep the app open for it.
async function settlePostedVideos() {
  const waiting = await db
    .select()
    .from(videos)
    .where(
      and(
        isNotNull(videos.postedAt),
        isNull(videos.generation),
        isNull(videos.failureReason),
        isNotNull(videos.userId),
      ),
    )
    // When there is no time for all of them, let others go first the next minute.
    .orderBy(sql`random()`)
    .limit(SETTLE_LIMIT);
  const failures = await workThrough(waiting, settlePostedVideo);
  if (failures > 0) {
    logger.warn('[HostedBeta] Could not check every posted video', { failures });
  }
}

export async function runHostedBetaCleanup(now = new Date()) {
  await Promise.all([settlePostedVideos(), tellWorkerWhatIsHidden(), refitVideos(now)]);
  await releaseTakenDownVideos(now);
  await endLongWaits(now);
  const rows = await db
    .select()
    .from(videos)
    .where(
      or(
        isNull(videos.userId),
        // Posted videos end above, where the climber hears why. Only their
        // failures are left to clear away.
        and(lte(videos.cleanupAfter, now), or(isNull(videos.postedAt), eq(videos.status, 'FAILED'))),
      ),
    )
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
  await boss.schedule(HOSTED_BETA_CLEANUP_QUEUE, '* * * * *', null, { tz: 'UTC' });
  await boss.work(HOSTED_BETA_CLEANUP_QUEUE, async () => {
    await runHostedBetaCleanup();
  });
}
