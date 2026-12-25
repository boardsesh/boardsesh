import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * What the shared-sends list does when its read is slow, busy or broken. What it
 * counts is tested against Postgres in climb-logs-social.test.ts.
 */

type StoredList = { rows: { userId: string; sharedSends: number }[]; complete: boolean };

const { runBuild, stored } = vi.hoisted(() => ({
  runBuild: vi.fn<() => Promise<unknown[]>>(),
  stored: [] as { list: unknown; seconds: number }[],
}));
vi.mock('../db/client', () => ({ dbRead: { transaction: () => runBuild() } }));
vi.mock('../utils/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: async (options: { ttlSeconds: (list: StoredList) => number; load: () => Promise<StoredList> }) => {
    const list = await options.load();
    stored.push({ list, seconds: options.ttlSeconds(list) });
    return list;
  },
}));

const { sharedSendsByClimber } = await import('../graphql/resolvers/social/shared-sends');

const TEN_MINUTES = 600;
const HALF_A_DAY = 43_200;
const ROWS = [{ userId: 'twin', sharedSends: 3 }];
/** Postgres' "canceling statement due to statement timeout", as the driver wraps it. */
const timeout = () => new Error('query failed', { cause: Object.assign(new Error('timeout'), { code: '57014' }) });

beforeEach(() => {
  runBuild.mockReset();
  stored.length = 0;
});

describe('sharedSendsByClimber', () => {
  it('keeps a whole list for half a day', async () => {
    runBuild.mockResolvedValue(ROWS);

    expect(await sharedSendsByClimber('viewer', 'kilter')).toEqual(new Map([['twin', 3]]));
    expect(stored).toEqual([{ list: { rows: ROWS, complete: true }, seconds: HALF_A_DAY }]);
  });

  it('compares fewer sends after a timeout, and keeps that list briefly', async () => {
    runBuild.mockRejectedValueOnce(timeout()).mockResolvedValueOnce(ROWS);

    expect(await sharedSendsByClimber('viewer', 'kilter')).toEqual(new Map([['twin', 3]]));
    expect(stored).toEqual([{ list: { rows: ROWS, complete: false }, seconds: TEN_MINUTES }]);
  });

  it('is empty when both reads time out, and does not keep that for long', async () => {
    runBuild.mockRejectedValue(timeout());

    expect(await sharedSendsByClimber('viewer', 'kilter')).toEqual(new Map());
    expect(runBuild).toHaveBeenCalledTimes(2);
    expect(stored).toEqual([{ list: { rows: [], complete: false }, seconds: TEN_MINUTES }]);
  });

  it('is empty and keeps nothing on any other failure', async () => {
    runBuild.mockRejectedValue(new Error('connection lost'));

    expect(await sharedSendsByClimber('viewer', 'kilter')).toEqual(new Map());
    expect(runBuild).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([]);
  });

  it('makes a third climber wait for a place, and gives up after 2 s', async () => {
    const finish: (() => void)[] = [];
    runBuild.mockImplementation(() => new Promise((resolve) => finish.push(() => resolve(ROWS))));
    const first = sharedSendsByClimber('one', 'kilter');
    const second = sharedSendsByClimber('two', 'kilter');
    const waiting = sharedSendsByClimber('three', 'kilter');
    await vi.waitFor(() => expect(finish).toHaveLength(2));

    finish[0]();
    await vi.waitFor(() => expect(finish).toHaveLength(3));
    // Two are building again, so the fourth waits its whole time for nothing.
    expect(await sharedSendsByClimber('four', 'kilter')).toEqual(new Map());

    finish[1]();
    finish[2]();
    expect((await Promise.all([first, second, waiting])).map((list) => list.size)).toEqual([1, 1, 1]);
  });
});
