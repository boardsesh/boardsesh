import type { JobWithMetadata, PgBoss } from 'pg-boss';
import { eq } from 'drizzle-orm';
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
 */

export type AccountPictureRemovalJob = { userId: string };

const EDGE_PURGE_TIMEOUT_MS = 5_000;

/**
 * Clear the picture from Cloudflare. The website holds the purge token, so it
 * makes the call. Sends every key the account can have had, not only the ones
 * just deleted: a retry finds no files, and an earlier picture may still be cached.
 */
async function purgeAvatarsAtEdge(keys: string[]): Promise<void> {
  // Without a public address the backend serves the files itself and nothing is at the edge.
  if (!getMediaPublicBaseUrl()) {
    return;
  }
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('REVALIDATE_SECRET is not set; the picture may still be cached at the edge');
    }
    return;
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
    if (process.env.NODE_ENV === 'production') {
      throw new Error('The media bucket is not configured; the picture cannot be deleted');
    }
    return;
  }
  const deletedKeys = await deleteAccountAvatars(userId);
  // After the files, or the edge could fetch one again.
  await purgeAvatarsAtEdge([...new Set([...accountAvatarKeys(userId), ...deletedKeys])]);
}

/**
 * Queue the removal inside the caller's transaction. Never throws and never
 * aborts the caller: the send runs in a savepoint. Returns whether it was
 * queued; when it was not, the caller removes the picture itself.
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
 * can land after the queued removal has looked. Call it once they are written.
 * When the account is gone this has them removed and returns true.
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
    await removeAccountPicture(userId);
  }
  return true;
}

export async function startAccountPictureRemoval(
  boss: PgBoss,
  /** Tests poll faster. */
  { pollingIntervalSeconds = MAINTENANCE_POLLING_INTERVAL_SECONDS }: { pollingIntervalSeconds?: number } = {},
): Promise<void> {
  await boss.work(
    ACCOUNT_PICTURE_REMOVAL_QUEUE,
    { localConcurrency: 1, batchSize: 1, pollingIntervalSeconds, includeMetadata: true },
    async (jobs: JobWithMetadata<AccountPictureRemovalJob>[]) => {
      for (const { id: jobId, data, retryCount, retryLimit } of jobs) {
        try {
          await removeAccountPicture(data.userId);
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
}
