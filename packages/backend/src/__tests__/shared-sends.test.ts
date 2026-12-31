import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * What the shared-sends list does when its read is slow, busy or broken. What it
 * counts is tested against Postgres in climb-logs-social.test.ts.
 */

const { runBuild } = vi.hoisted(() => ({ runBuild: vi.fn<() => Promise<unknown[]>>() }));
vi.mock('../db/client', () => ({ db: { transaction: () => runBuild() } }));
vi.mock('../utils/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('../graphql/resolvers/social/climb-log-query', () => ({ climbUuidCondition: vi.fn() }));

const { sharedSendsByClimber } = await import('../graphql/resolvers/social/shared-sends');

const ROWS = [{ userId: 'twin', sharedSends: 50 }];
const read = (viewer: string) => sharedSendsByClimber(viewer, 'kilter', 'climb');

beforeEach(() => {
  runBuild.mockReset();
});

describe('sharedSendsByClimber', () => {
  it('coalesces only identical in-flight reads and never reuses an earlier result', async () => {
    runBuild.mockResolvedValueOnce(ROWS).mockResolvedValue([]);
    const [first, same, other] = await Promise.all([
      read('viewer'),
      read('viewer'),
      sharedSendsByClimber('viewer', 'kilter', 'another'),
    ]);
    expect(first).toEqual(new Map([['twin', 50]]));
    expect(same).toEqual(first);
    expect(other).toEqual(new Map());
    expect(runBuild).toHaveBeenCalledTimes(2);
    expect(await read('viewer')).toEqual(new Map());
    expect(runBuild).toHaveBeenCalledTimes(3);
  });

  it('does not query for spray walls', async () => {
    expect(await sharedSendsByClimber('viewer', 'spray', 'climb')).toEqual(new Map());
    expect(runBuild).not.toHaveBeenCalled();
  });

  it('fails closed on a timeout without falling back to a partial list', async () => {
    runBuild.mockRejectedValueOnce(new Error('statement timeout'));
    expect(await read('viewer')).toEqual(new Map());
    expect(runBuild).toHaveBeenCalledTimes(1);
  });

  it('makes a third climber wait for a place, and gives up after 2 s', async () => {
    const finish: (() => void)[] = [];
    runBuild.mockImplementation(() => new Promise((resolve) => finish.push(() => resolve(ROWS))));
    const first = read('one');
    const second = read('two');
    const waiting = read('three');
    await vi.waitFor(() => expect(finish).toHaveLength(2));

    finish[0]();
    await vi.waitFor(() => expect(finish).toHaveLength(3));
    // Two are building again, so the fourth waits its whole time for nothing.
    expect(await read('four')).toEqual(new Map());

    finish[1]();
    finish[2]();
    expect((await Promise.all([first, second, waiting])).map((list) => list.size)).toEqual([1, 1, 1]);
  });
});
