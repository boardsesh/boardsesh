/**
 * The trending family module without a database: where it runs, when, and how
 * `execute` hands the job its reads, writes and signal. The job itself runs
 * against the test database in src/__tests__/climb-trending.test.ts.
 */
import { expect, it, vi } from 'vitest';
import type { DbInstance } from '@boardsesh/db/client';

const jobs = vi.hoisted(() => ({ runRefreshClimbTrending: vi.fn() }));
vi.mock('@boardsesh/db/jobs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/db/jobs')>();
  return { ...actual, ...jobs };
});

const { familiesForRole, requireFamily } = await import('../families');
const { refreshClimbTrendingFamily } = await import('../families/refresh-climb-trending');

type Context = Parameters<typeof refreshClimbTrendingFamily.execute>[0];

const database = { marker: 'unfenced-database' } as unknown as DbInstance;

it('is registered on the batch role only', () => {
  expect(requireFamily('refresh-climb-trending')).toBe(refreshClimbTrendingFamily);
  expect(refreshClimbTrendingFamily.roles).toEqual(['batch']);
  expect(familiesForRole('batch')).toContain(refreshClimbTrendingFamily);
});

it('is scheduled only once the backend switch is on', () => {
  expect(refreshClimbTrendingFamily.scheduleSwitch).toBe('CLIMB_TRENDING_SCHEDULE');
});

it('runs once a night, gives up before the next night, and has one queue slot', async () => {
  const { options, schedules, payload } = refreshClimbTrendingFamily;
  expect(schedules?.map(({ key, cron }) => ({ key, cron }))).toEqual([{ key: 'nightly', cron: '50 6 * * *' }]);
  expect(await schedules?.[0].fanOut(database)).toEqual([{ payload: {} }]);
  expect(options.deadlineSeconds).toBeLessThan(24 * 60 * 60);
  expect(options.heartbeatSeconds).toBeLessThan(options.expireInSeconds);
  expect(payload.safeParse({ board: 'kilter' }).success).toBe(false);
  expect(refreshClimbTrendingFamily.singletonKey?.({})).toBe('nightly');
});

it('reads unfenced and writes through the fence', async () => {
  const fencedTransaction = { marker: 'fenced-transaction' };
  const transaction = vi.fn(async (callback: (transaction: never) => Promise<unknown>) =>
    callback(fencedTransaction as never),
  );
  const context: Context = {
    runId: '00000000-0000-4000-8000-000000000001',
    family: 'refresh-climb-trending',
    signal: new AbortController().signal,
    expiresAt: Date.now() + 60 * 60 * 1000,
    enqueue: async () => {
      throw new Error('enqueue not expected');
    },
    database,
    transaction: transaction as Context['transaction'],
  };
  await refreshClimbTrendingFamily.execute(context, {});
  const [options] = jobs.runRefreshClimbTrending.mock.calls[0];
  expect(options).toMatchObject({ db: database, signal: context.signal });
  await expect(options.transact(async (writer: unknown) => writer)).resolves.toBe(fencedTransaction);
  expect(transaction).toHaveBeenCalledTimes(1);
});
