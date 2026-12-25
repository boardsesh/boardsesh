import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import {
  ACCOUNT_PICTURE_REMOVAL_QUEUE,
  ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS,
  initializeJobQueueSchema,
} from '@boardsesh/db/job-queue-schema';
import { stubRuntime } from './helpers/runtime-environment';

/**
 * When the removal of a deleted account's picture is queued, against a running
 * pg-boss, and what its worker does. The bucket is a set of keys in memory.
 */

const bucket = vi.hoisted(() => ({ keys: new Set<string>(), failures: 0, listed: 0 }));

vi.mock('../storage/s3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage/s3')>()),
  isS3Configured: () => true,
  // No public address, so there is no edge to purge: the unit test covers that step.
  getMediaPublicBaseUrl: () => null,
  listS3Objects: async (_bucket: string, prefix: string) => {
    bucket.listed += 1;
    if (bucket.failures > 0) {
      bucket.failures -= 1;
      throw new Error('synthetic storage failure');
    }
    return [...bucket.keys].filter((key) => key.startsWith(prefix)).map((key) => ({ key }));
  },
  deleteFromS3: async (_bucket: string, key: string) => {
    bucket.keys.delete(key);
  },
}));

// Staged deletion of an account whose deletion already committed: its subject is
// gone. The checks around it are covered in auth/current-store/__tests__/account-deletion.test.ts.
const staged = vi.hoisted(() => ({ on: false }));
vi.mock('../auth/current-store/authority-configuration', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/current-store/authority-configuration')>();
  return {
    ...actual,
    currentStoreAccountDeletionConfiguration: () =>
      staged.on ? { mode: 'reserved-staging', authority: {} } : actual.currentStoreAccountDeletionConfiguration(),
  };
});
vi.mock('../auth/current-store/account-deletion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/current-store/account-deletion')>()),
  captureAccountDeletionCommand: () => ({}),
  lockReservedDeletionSubject: async () => undefined,
}));
vi.mock('../auth/authority/account-deletion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../auth/authority/account-deletion')>()),
  beginIdentityAccountDeletion: async () => ({ command: {} }),
}));

const { db } = await import('../db/client');
const { requireJobQueue, startJobQueue, stopJobQueue } = await import('../services/job-queue');
const { queueAccountPictureRemoval, removePictureUploadedAfterDeletion, startAccountPictureRemoval } =
  await import('../services/account-picture-removal');
const { userMutations } = await import('../graphql/resolvers/users/mutations');
const { logger } = await import('../utils/logger');

async function createUser(): Promise<string> {
  const userId = randomUUID();
  await db.insert(dbSchema.users).values({ id: userId, email: `${userId}@example.invalid` });
  return userId;
}

const accountExists = async (userId: string): Promise<boolean> =>
  (await db.select().from(dbSchema.users).where(eq(dbSchema.users.id, userId))).length > 0;

function deleteAccount(userId: string) {
  const context = { connectionId: `picture-${userId}`, isAuthenticated: true, userId } as ConnectionContext;
  return userMutations.deleteAccount(null, { input: { removeSetterName: false } }, context);
}

type Removal = { state: string; retry_count: number; retry_in_seconds: number };
async function removals(userId: string): Promise<Removal[]> {
  const rows = await db.execute<Removal>(
    sql`SELECT state::text AS state, retry_count, EXTRACT(EPOCH FROM start_after - now())::int AS retry_in_seconds
        FROM pgboss.job WHERE name = ${ACCOUNT_PICTURE_REMOVAL_QUEUE} AND data = ${JSON.stringify({ userId })}::jsonb`,
  );
  return Array.from(rows);
}

/** Make the next send fail as a real statement error, as a missing queue would. */
function failNextPictureSend() {
  const boss = requireJobQueue();
  const send = boss.send.bind(boss) as (...args: unknown[]) => Promise<string | null>;
  vi.spyOn(boss, 'send').mockImplementation((async (...args: unknown[]) => {
    if (args[0] === ACCOUNT_PICTURE_REMOVAL_QUEUE) {
      await (args[2] as { db: { executeSql(text: string): Promise<unknown> } }).db.executeSql('SELECT 1 / 0');
    }
    return send(...args);
  }) as typeof boss.send);
}

beforeAll(async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  try {
    await initializeJobQueueSchema(drizzle(client));
  } finally {
    await client.end();
  }
  await startJobQueue();
  await requireJobQueue().deleteAllJobs(ACCOUNT_PICTURE_REMOVAL_QUEUE);
});
afterAll(() => stopJobQueue());
beforeEach(() => {
  bucket.keys.clear();
  bucket.failures = 0;
  bucket.listed = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('queueing', () => {
  it('queues one removal with the deletion, and does not wait for storage', async () => {
    const userId = await createUser();
    bucket.keys.add(`avatars/${userId}.jpg`);
    bucket.failures = Infinity;

    await expect(deleteAccount(userId)).resolves.toBe(true);

    expect(await accountExists(userId)).toBe(false);
    expect(await removals(userId)).toMatchObject([{ state: 'created', retry_count: 0 }]);
    expect(bucket.listed).toBe(0);
  });

  it('leaves no removal behind when the deletion rolls back', async () => {
    const userId = await createUser();
    await expect(
      db.transaction(async (transaction) => {
        expect(await queueAccountPictureRemoval(transaction, userId)).toBe(true);
        throw new Error('deletion rolled back');
      }),
    ).rejects.toThrow('deletion rolled back');
    expect(await removals(userId)).toEqual([]);
  });

  it('still deletes the account when the removal cannot be queued, and removes the picture right away', async () => {
    const userId = await createUser();
    bucket.keys.add(`avatars/${userId}.png`);
    failNextPictureSend();

    await expect(deleteAccount(userId)).resolves.toBe(true);

    expect(await accountExists(userId)).toBe(false);
    expect(await removals(userId)).toEqual([]);
    expect(bucket.keys.size).toBe(0);
  });

  it('still deletes the account when queueing and storage both fail', async () => {
    const userId = await createUser();
    failNextPictureSend();
    bucket.failures = Infinity;
    const errorLog = vi.spyOn(logger, 'error');

    await expect(deleteAccount(userId)).resolves.toBe(true);

    expect(await accountExists(userId)).toBe(false);
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('nothing will retry'),
      expect.objectContaining({ userId }),
    );
  });

  it('leaves the picture to the first request when a deletion is repeated', async () => {
    staged.on = true;
    try {
      const userId = randomUUID();
      await expect(deleteAccount(userId)).resolves.toBe(true);
      expect(await removals(userId)).toEqual([]);
      expect(bucket.listed).toBe(0);
    } finally {
      staged.on = false;
    }
  });
});

describe('an upload that finishes after the deletion', () => {
  it('queues another removal only when the account is gone', async () => {
    const present = await createUser();
    expect(await removePictureUploadedAfterDeletion(present)).toBe(false);
    expect(await removals(present)).toEqual([]);

    const gone = randomUUID();
    expect(await removePictureUploadedAfterDeletion(gone)).toBe(true);
    expect(await removals(gone)).toHaveLength(1);
  });
});

describe('the queue', () => {
  it('has the options the migrator set, and its retries end before the job expires', async () => {
    expect(await requireJobQueue().getQueue(ACCOUNT_PICTURE_REMOVAL_QUEUE)).toMatchObject(
      ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS,
    );
    const { retryDelay, retryDelayMax, retryLimit, retentionSeconds } = ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS;
    // pg-boss waits at most twice the backoff step, capped.
    const longest = Array.from({ length: retryLimit }, (_, retry) =>
      Math.min(retryDelayMax, retryDelay * 2 ** (retry + 1)),
    ).reduce((total, seconds) => total + seconds, 0);
    expect(longest).toBeLessThan(retentionSeconds);
  });
});

// Last: from here on a worker takes the jobs.
describe('the worker', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    await requireJobQueue().deleteAllJobs(ACCOUNT_PICTURE_REMOVAL_QUEUE);
    // Only a production backend registers the worker.
    stubRuntime();
    await expect(startAccountPictureRemoval(requireJobQueue(), { pollingIntervalSeconds: 0.5 })).resolves.toBe(true);
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await requireJobQueue().offWork(ACCOUNT_PICTURE_REMOVAL_QUEUE, { wait: true });
  });

  async function settledRemoval(userId: string): Promise<Removal> {
    return vi.waitFor(
      async () => {
        const [removal] = await removals(userId);
        expect(['completed', 'retry', 'failed']).toContain(removal?.state);
        return removal;
      },
      { timeout: 20_000, interval: 200 },
    );
  }

  it('deletes the picture and its smaller sizes once the account is gone', async () => {
    const userId = await createUser();
    const other = `avatars/${randomUUID()}.jpg`;
    for (const key of [
      `avatars/${userId}.jpg`,
      `avatars/${userId}.jpg@64.jpg`,
      `avatars/${userId}.jpg@280.jpg`,
      other,
    ]) {
      bucket.keys.add(key);
    }

    await deleteAccount(userId);

    expect(await settledRemoval(userId)).toMatchObject({ state: 'completed' });
    expect([...bucket.keys]).toEqual([other]);
  });

  it('tries again a minute or two later when storage fails, and then deletes it', async () => {
    const userId = await createUser();
    bucket.keys.add(`avatars/${userId}.jpg`);
    bucket.failures = 1;

    await deleteAccount(userId);

    const failed = await settledRemoval(userId);
    expect(failed).toMatchObject({ state: 'retry', retry_count: 0 });
    expect(failed.retry_in_seconds).toBeGreaterThanOrEqual(55);
    expect(failed.retry_in_seconds).toBeLessThanOrEqual(120);
    expect(bucket.keys.size).toBe(1);

    // Bring the retry forward instead of waiting for it.
    await db.execute(
      sql`UPDATE pgboss.job SET start_after = now()
          WHERE name = ${ACCOUNT_PICTURE_REMOVAL_QUEUE} AND data = ${JSON.stringify({ userId })}::jsonb`,
    );
    await vi.waitFor(
      async () => expect(await removals(userId)).toMatchObject([{ state: 'completed', retry_count: 1 }]),
      {
        timeout: 20_000,
        interval: 200,
      },
    );
    expect(bucket.keys.size).toBe(0);
  });

  it('logs an error when it is out of retries, so somebody can run it again', async () => {
    const userId = randomUUID();
    bucket.failures = 1;
    const errorLog = vi.spyOn(logger, 'error');
    await requireJobQueue().send(ACCOUNT_PICTURE_REMOVAL_QUEUE, { userId }, { retryLimit: 0 });

    expect(await settledRemoval(userId)).toMatchObject({ state: 'failed' });
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('out of retries'),
      expect.objectContaining({ userId, jobId: expect.any(String) }),
    );
  });
});
