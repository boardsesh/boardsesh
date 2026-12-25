import type { JobWithMetadata, PgBoss } from 'pg-boss';
import { eq } from 'drizzle-orm';
import { isProductionSentryEnvironment, resolveSentryEnvironment } from '@boardsesh/db/client/config';
import { users } from '@boardsesh/db/schema';
import { ACCOUNT_PICTURE_REMOVAL_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db, type Database } from '../db/client';
import { accountAvatarKeys, deleteAccountAvatars } from '../storage/account-avatars';
import { getMediaPublicBaseUrl, isS3Configured } from '../storage/s3';
import { logger } from '../utils/logger';
import { enqueueOn, getJobQueue } from './job-queue';
import { MAINTENANCE_POLLING_INTERVAL_SECONDS } from './job-queue-client';

/**
 * Deletes the profile picture of a deleted account: the files in the `media`
 * bucket, then the copies Cloudflare holds (docs/operations/user-media-storage.md,
 * "When an account is deleted").
 *
 * The work is a pg-boss job queued in the transaction that deletes the account.
 * So it exists exactly when the deletion commits, storage is never called inside
 * that transaction, and a failure is tried again without holding up the deletion.
 *
 * "Production" here is the environment resolved by `@boardsesh/db/client/config`:
 * the production backend runs with NODE_ENV unset. A setting missing there must
 * fail the job, because a completed one leaves no record of what was not removed.
 */

export type AccountPictureRemovalJob = { userId: string };

const EDGE_PURGE_TIMEOUT_MS = 5_000;
const REMOVAL_WITHOUT_JOB_TIMEOUT_MS = 10_000;
/** Shorter than the queue's `expireInSeconds`: pg-boss ends a job that takes longer without telling its handler. */
const REMOVAL_JOB_TIMEOUT_MS = 100_000;

/**
 * Clear the picture from Cloudflare. The website holds the purge token, so it
 * makes the call. Sends every key the account can have had, not only the ones
 * just deleted: a retry finds no files, and an earlier picture may still be cached.
 */
async function purgeAvatarsAtEdge(keys: string[]): Promise<void> {
  const secret = process.env.REVALIDATE_SECRET;
  // Elsewhere the backend often serves the files itself, or has no website to ask.
  // Production always purges: without a public address now, copies from before remain.
  if (!isProductionSentryEnvironment() && (!secret || !getMediaPublicBaseUrl())) {
    return;
  }
  if (!secret) {
    throw new Error('REVALIDATE_SECRET is not set; the picture may still be cached at the edge');
  }
  const webUrl = process.env.BOARDSESH_WEB_URL ?? 'https://www.boardsesh.com';
  const response = await fetch(`${webUrl}/api/internal/purge-avatar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify({ keys }),
    redirect: 'error',
    signal: AbortSignal.timeout(EDGE_PURGE_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`Avatar purge answered HTTP ${response.status}`);
  }
}

/** Safe to run again at any point. Throws when a file or a cached copy may be left. */
export async function removeAccountPicture(userId: string): Promise<void> {
  if (!isS3Configured('media')) {
    if (isProductionSentryEnvironment()) {
      throw new Error('The media bucket is not configured; the picture cannot be deleted');
    }
    return;
  }
  const deletedKeys = await deleteAccountAvatars(userId);
  // After the files, or the edge could fetch one again.
  await purgeAvatarsAtEdge([...new Set([...accountAvatarKeys(userId), ...deletedKeys])]);
}

/** The storage client has no time limit of its own, so a call that hangs would never end and never be logged. */
async function removeAccountPictureWithin(timeoutMs: number, userId: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Not finished in time; it may still finish')), timeoutMs);
  });
  try {
    await Promise.race([removeAccountPicture(userId), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The one try that is left when the job could not be queued. Never throws, and
 * never keeps the caller waiting for long. Nothing tries again, so a failure is
 * an error for an operator.
 */
export async function removeAccountPictureWithoutJob(userId: string): Promise<void> {
  try {
    await removeAccountPictureWithin(REMOVAL_WITHOUT_JOB_TIMEOUT_MS, userId);
  } catch (error) {
    logger.error('[AccountPicture] Picture of a deleted account not removed, and nothing will retry', {
      userId,
      error,
    });
  }
}

/**
 * Queue the removal inside the caller's transaction. Never throws and never
 * aborts the caller: the send runs in a savepoint. Returns whether it was
 * queued; when it was not, `removeAccountPictureWithoutJob` is what is left.
 */
export async function queueAccountPictureRemoval(
  database: Pick<Database, 'transaction'>,
  userId: string,
): Promise<boolean> {
  const boss = getJobQueue();
  if (!boss) {
    return false;
  }
  try {
    await database.transaction(async (savepoint) => {
      const job: AccountPictureRemovalJob = { userId };
      if (!(await boss.send(ACCOUNT_PICTURE_REMOVAL_QUEUE, job, { db: enqueueOn(savepoint) }))) {
        throw new Error('ACCOUNT_PICTURE_REMOVAL_NOT_QUEUED');
      }
    });
    return true;
  } catch (error) {
    logger.warn('[AccountPicture] Could not queue the removal', { userId, error });
    return false;
  }
}

/**
 * For an upload that was still running when its account was deleted: its files
 * can land after the queued removal has looked. Call it once every write has
 * ended, also when one failed. When the account is gone this has them removed
 * and returns true. Never throws.
 */
export async function removePictureUploadedAfterDeletion(userId: string): Promise<boolean> {
  let account: { id: string } | undefined;
  try {
    [account] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  } catch (error) {
    // Almost every upload is for an account that is still there: keep the picture.
    logger.warn('[AccountPicture] Could not check the account behind an upload', { userId, error });
    return false;
  }
  if (account) {
    return false;
  }
  if (!(await queueAccountPictureRemoval(db, userId))) {
    await removeAccountPictureWithoutJob(userId);
  }
  return true;
}

/**
 * Work the removal queue on this replica, but only on a production backend that
 * has the media bucket. Anywhere else, a debug run on the production database
 * included, a worker would look in the wrong place or nowhere, complete the job
 * and use up the only record of that picture. There the jobs wait in `created`
 * (up to the queue's 14-day `retentionSeconds`) for a backend that can do them.
 *
 * Returns whether the worker was registered.
 */
export async function startAccountPictureRemoval(
  boss: PgBoss,
  /** Tests poll faster. */
  { pollingIntervalSeconds = MAINTENANCE_POLLING_INTERVAL_SECONDS }: { pollingIntervalSeconds?: number } = {},
): Promise<boolean> {
  const environment = resolveSentryEnvironment();
  const mediaBucketConfigured = isS3Configured('media');
  if (environment !== 'production' || !mediaBucketConfigured) {
    const level = environment === 'production' ? 'error' : 'info';
    logger[level]('[AccountPicture] Not working the picture removal queue on this backend; jobs wait', {
      environment,
      mediaBucketConfigured,
      // Sentry gets only the error logs that hold an error.
      ...(environment === 'production' ? { error: new Error('The media bucket is not configured') } : {}),
    });
    return false;
  }
  await boss.work(
    ACCOUNT_PICTURE_REMOVAL_QUEUE,
    { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds, includeMetadata: true },
    async (jobs: JobWithMetadata<AccountPictureRemovalJob>[]) => {
      for (const { id: jobId, data, retryCount, retryLimit } of jobs) {
        try {
          await removeAccountPictureWithin(REMOVAL_JOB_TIMEOUT_MS, data.userId);
        } catch (error) {
          if (retryCount >= retryLimit) {
            logger.error('[AccountPicture] Picture of a deleted account not removed, out of retries', {
              ...data,
              jobId,
              error,
            });
          } else {
            logger.warn('[AccountPicture] Picture of a deleted account not removed yet; will retry', { jobId, error });
          }
          throw error;
        }
      }
    },
  );
  return true;
}
