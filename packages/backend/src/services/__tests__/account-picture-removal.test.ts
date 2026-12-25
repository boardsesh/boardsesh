import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { PgBoss } from 'pg-boss';
import { ACCOUNT_PICTURE_REMOVAL_QUEUE, ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS } from '@boardsesh/db/job-queue-schema';
import { stubRuntime } from '../../__tests__/helpers/runtime-environment';

const stored = vi.hoisted(() => ({
  keys: new Set<string>(),
  configured: true,
  publicBaseUrl: 'https://media.example.test' as string | null,
  failDelete: false,
  hangs: false,
  steps: [] as string[],
}));

vi.mock('../../storage/s3', () => ({
  isS3Configured: () => stored.configured,
  getMediaPublicBaseUrl: () => stored.publicBaseUrl,
  listS3Objects: async (bucket: string, prefix: string) => {
    if (stored.hangs) {
      await new Promise(() => undefined);
    }
    return [...stored.keys].filter((key) => bucket === 'media' && key.startsWith(prefix)).map((key) => ({ key }));
  },
  deleteFromS3: async (_bucket: string, key: string) => {
    if (stored.failDelete) {
      throw new Error('synthetic storage failure');
    }
    stored.keys.delete(key);
    stored.steps.push('delete');
  },
}));

const { accountAvatarKeys } = await import('../../storage/account-avatars');
const { removeAccountPicture, removeAccountPictureWithoutJob, startAccountPictureRemoval } =
  await import('../account-picture-removal');
const { logger } = await import('../../utils/logger');

const USER_ID = '33333333-3333-4333-8333-333333333333';
const purge = vi.fn<typeof fetch>();

function purgedKeys(): string[] {
  return (JSON.parse(purge.mock.calls[0]?.[1]?.body as string) as { keys: string[] }).keys;
}

beforeEach(() => {
  stored.keys = new Set(accountAvatarKeys(USER_ID).filter((key) => key.includes('.jpg')));
  stored.configured = true;
  stored.publicBaseUrl = 'https://media.example.test';
  stored.failDelete = false;
  stored.hangs = false;
  stored.steps = [];
  purge.mockReset();
  purge.mockImplementation(async () => {
    stored.steps.push('purge');
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', purge);
  vi.stubEnv('REVALIDATE_SECRET', 'test-secret');
  vi.stubEnv('BOARDSESH_WEB_URL', 'https://web.example.test');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('removeAccountPicture', () => {
  it('names the picture and its six smaller sizes for each of the four file types', () => {
    const keys = accountAvatarKeys(USER_ID);
    expect(new Set(keys).size).toBe(28);
    expect(keys).toContain(`avatars/${USER_ID}.jpg`);
    expect(keys).toContain(`avatars/${USER_ID}.jpg@64.jpg`);
    expect(keys).toContain(`avatars/${USER_ID}.webp@280.jpg`);
  });

  it('deletes every file of this account, sizes we no longer write included, and nothing else', async () => {
    const others = [`avatars/${USER_ID}0.jpg`, 'avatars/other.jpg', `gym-logos/${USER_ID}.jpg`];
    for (const key of [`avatars/${USER_ID}.jpg@512.jpg`, ...others]) {
      stored.keys.add(key);
    }

    await removeAccountPicture(USER_ID);

    expect([...stored.keys].sort()).toEqual([...others].sort());
    expect(purgedKeys()).toContain(`avatars/${USER_ID}.jpg@512.jpg`);
  });

  it('asks the website to clear every possible file, after the files are gone', async () => {
    await removeAccountPicture(USER_ID);

    expect(purge).toHaveBeenCalledOnce();
    const [url, options] = purge.mock.calls[0];
    expect(url).toBe('https://web.example.test/api/internal/purge-avatar');
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer test-secret' },
    });
    expect(purgedKeys().sort()).toEqual(accountAvatarKeys(USER_ID).sort());
    expect(stored.steps.at(-1)).toBe('purge');
    expect(stored.steps.filter((step) => step === 'purge')).toHaveLength(1);
  });

  it('still clears the edge when the files are already gone, as on a second try', async () => {
    stored.keys.clear();
    await removeAccountPicture(USER_ID);
    expect(purgedKeys()).toHaveLength(28);
  });

  it('fails when a file could not be deleted, and leaves the edge for the next try', async () => {
    stored.failDelete = true;
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow('synthetic storage failure');
    expect(purge).not.toHaveBeenCalled();
  });

  it.each([401, 404, 502])('fails when the purge answers %i, with the files already deleted', async (status) => {
    purge.mockResolvedValueOnce(new Response(null, { status }));
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow(`HTTP ${status}`);
    expect(stored.keys.size).toBe(0);
  });

  it('without a public address it purges in production only, where older copies can still be cached', async () => {
    stored.publicBaseUrl = null;
    await removeAccountPicture(USER_ID);
    expect(stored.keys.size).toBe(0);
    expect(purge).not.toHaveBeenCalled();

    stubRuntime();
    await removeAccountPicture(USER_ID);
    expect(purge).toHaveBeenCalledOnce();
  });

  // The production backend runs with NODE_ENV unset, and stubRuntime() repeats that.
  it.each([
    ['the media bucket', () => (stored.configured = false), /media bucket/],
    ['the purge secret', () => vi.stubEnv('REVALIDATE_SECRET', undefined), /REVALIDATE_SECRET/],
  ])('without %s it fails in production, but not in development', async (_missing, arrange, message) => {
    arrange();
    await expect(removeAccountPicture(USER_ID)).resolves.toBeUndefined();
    stubRuntime();
    await expect(removeAccountPicture(USER_ID)).rejects.toThrow(message);
    expect(purge).not.toHaveBeenCalled();
  });
});

describe('removeAccountPictureWithoutJob', () => {
  it('removes the picture', async () => {
    await removeAccountPictureWithoutJob(USER_ID);
    expect(stored.keys.size).toBe(0);
    expect(purge).toHaveBeenCalledOnce();
  });

  it('logs a failure with the account instead of throwing', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockReturnValue(logger);
    stored.failDelete = true;

    await expect(removeAccountPictureWithoutJob(USER_ID)).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('nothing will retry'), {
      userId: USER_ID,
      error: expect.objectContaining({ message: 'synthetic storage failure' }),
    });
  });

  it('stops waiting after ten seconds when storage never answers', async () => {
    vi.useFakeTimers();
    const errorLog = vi.spyOn(logger, 'error').mockReturnValue(logger);
    stored.hangs = true;
    let done = false;
    const removal = removeAccountPictureWithoutJob(USER_ID).then(() => (done = true));

    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await removal;

    expect(errorLog).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('nothing will retry'),
      expect.objectContaining({ userId: USER_ID }),
    );
  });
});

describe('startAccountPictureRemoval', () => {
  function fakeQueue() {
    const work = vi.fn(
      async (_queue: string, _options: object, _handler: (jobs: object[]) => Promise<void>) => 'worker-id',
    );
    return { work, boss: { work } as unknown as PgBoss };
  }

  it.each([
    ['a development backend on the production database', { NODE_ENV: 'development' }, 'info'],
    ['a preview backend', { SENTRY_ENVIRONMENT: 'preview' }, 'info'],
    ['a production backend without the media bucket', {}, 'error'],
  ] as const)('registers no worker on %s, so the jobs wait', async (_backend, runtime, level) => {
    stubRuntime(runtime);
    stored.configured = level === 'info';
    const log = vi.spyOn(logger, level).mockReturnValue(logger);
    const { work, boss } = fakeQueue();

    await expect(startAccountPictureRemoval(boss)).resolves.toBe(false);

    expect(work).not.toHaveBeenCalled();
    // Sentry takes only the error logs that hold an error.
    const context = level === 'error' ? { error: expect.any(Error) } : {};
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('jobs wait'),
      expect.objectContaining({ mediaBucketConfigured: level === 'info', ...context }),
    );
  });

  it('works the queue one job at a time on a production backend with the media bucket', async () => {
    stubRuntime();
    const { work, boss } = fakeQueue();

    await expect(startAccountPictureRemoval(boss)).resolves.toBe(true);

    expect(work).toHaveBeenCalledExactlyOnceWith(
      ACCOUNT_PICTURE_REMOVAL_QUEUE,
      expect.objectContaining({ batchSize: 1, localConcurrency: 1, includeMetadata: true }),
      expect.any(Function),
    );
  });

  it('ends a last try that hangs before pg-boss does, so it is logged', async () => {
    stubRuntime();
    const { work, boss } = fakeQueue();
    await startAccountPictureRemoval(boss);
    const [, , handler] = work.mock.calls[0];
    vi.useFakeTimers();
    const errorLog = vi.spyOn(logger, 'error').mockReturnValue(logger);
    stored.hangs = true;

    const lastTry = handler([{ id: 'job-1', data: { userId: USER_ID }, retryCount: 20, retryLimit: 20 }]);
    const failure = expect(lastTry).rejects.toThrow('Not finished in time');
    await vi.advanceTimersByTimeAsync(ACCOUNT_PICTURE_REMOVAL_QUEUE_OPTIONS.expireInSeconds * 1000 - 1);
    await failure;

    expect(errorLog).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('out of retries'),
      expect.objectContaining({ userId: USER_ID, jobId: 'job-1' }),
    );
  });
});
