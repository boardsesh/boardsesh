import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { MAX_RING_NUMBERS } from '@boardsesh/board-art-geometry/ring';
import { MAX_HOLDS_PER_WALL } from '@boardsesh/board-config';
import { MAX_SYNCED_QUEUE_ITEMS } from '@boardsesh/queue';
import { logRefusedRequest, REFUSED_REQUEST_LOG_WINDOW_MS } from '../graphql/refused-request-log';
import { readMaxRequestBytes } from '../graphql/request-limits';
import { logger } from '../utils/logger';
import { ClimbQueueItemSchema } from '../validation/schemas/climbs';

const MIB = 1024 * 1024;

describe('the configured request size', () => {
  let warnings: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnings = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([undefined, '', '  '])('is 16 MiB when nothing is set (%j)', (configured) => {
    expect(readMaxRequestBytes(configured)).toBe(16 * MIB);
    expect(warnings).not.toHaveBeenCalled();
  });

  it.each([
    ['16', 16],
    [' 32 ', 32],
    ['100', 100],
  ])('can be raised to %j', (configured, mebibytes) => {
    expect(readMaxRequestBytes(configured)).toBe(mebibytes * MIB);
    expect(warnings).not.toHaveBeenCalled();
  });

  it('is read from GRAPHQL_MAX_REQUEST_MIB at startup', async () => {
    vi.stubEnv('GRAPHQL_MAX_REQUEST_MIB', '32');
    vi.resetModules();
    const { MAX_REQUEST_BYTES } = await import('../graphql/request-limits');
    expect(MAX_REQUEST_BYTES).toBe(32 * MIB);
  });

  it.each(['0', '15', '101', '-32', '32.5', '32MB', '1e2', '16777216', 'lots'])(
    'stays 16 MiB for %j and says so once',
    (configured) => {
      expect(readMaxRequestBytes(configured)).toBe(16 * MIB);
      expect(warnings).toHaveBeenCalledTimes(1);
    },
  );
});

describe('the largest requests an app sends', () => {
  /** Text in Japanese, at three bytes a character. */
  const text = (characters: number) => '\u5ca9'.repeat(characters);
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const fits = (variables: unknown) => Buffer.byteLength(JSON.stringify(variables)) < readMaxRequestBytes(undefined);

  it('fits a full queue with every text at its longest', () => {
    const item = {
      uuid: id,
      climb: {
        uuid: id,
        boardType: 'moonboard',
        layoutId: 1,
        setter_username: text(100),
        userId: id,
        name: text(200),
        description: text(2_000),
        frames: 'p1234r15'.repeat(1_250),
        controllerRouteUuid: id,
        angle: 40,
        ascensionist_count: 100_000,
        difficulty: '7a/V6',
        quality_average: '2.75',
        stars: 4.5,
        difficulty_error: '0.25',
        benchmark_difficulty: '7a/V6',
        published_at: '2026-12-25T12:00:00.000Z',
        compatibleSizeIds: Array.from({ length: 50 }, (_, index) => index + 1),
        requiredSetIds: Array.from({ length: 50 }, (_, index) => index + 1),
      },
      addedBy: text(100),
      addedByUser: { id, username: text(100), avatarUrl: 'https://example.com/'.padEnd(500, 'a') },
      tickedBy: Array.from({ length: 100 }, () => id),
    };
    expect(ClimbQueueItemSchema.safeParse(item).error).toBeUndefined();
    // The climb on the wall comes on top of the queue, and once more by itself.
    const queue = Array.from({ length: MAX_SYNCED_QUEUE_ITEMS + 1 }, () => item);
    expect(fits({ queue, currentClimbQueueItem: item })).toBe(true);
  });

  it('fits a full spray wall with every outline at its longest', () => {
    const outline = Array.from({ length: MAX_RING_NUMBERS }, () => -1 / 3);
    const hold = { id: 1_000_000, cx: 10_000, cy: 10_000, r: 1_000, outline, source: 'AUTO', confidence: 1 / 3 };
    expect(fits({ holds: Array.from({ length: MAX_HOLDS_PER_WALL }, () => hold) })).toBe(true);
  });
});

describe('the log of refused requests', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('writes the first one, then one total for the rest of the minute', () => {
    const warnings = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const refused = { transport: 'http', unit: 'bytes', limit: 100, client: 'boardsesh-mobile/2.9.0 (ios)' } as const;

    for (let size = 101; size <= 140; size += 1) {
      logRefusedRequest({ ...refused, size });
    }
    expect(warnings.mock.calls).toEqual([['[GraphQL] Request over the size limit', { ...refused, size: 101 }]]);

    vi.advanceTimersByTime(REFUSED_REQUEST_LOG_WINDOW_MS);
    expect(warnings).toHaveBeenCalledTimes(2);
    expect(warnings).toHaveBeenLastCalledWith('[GraphQL] More requests over the size limit', {
      transport: 'http',
      unit: 'bytes',
      limit: 100,
      more: 39,
    });

    logRefusedRequest({ ...refused, size: 200 });
    expect(warnings).toHaveBeenLastCalledWith('[GraphQL] Request over the size limit', { ...refused, size: 200 });
  });

  it('writes no total when there was only one', () => {
    const warnings = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    logRefusedRequest({ transport: 'ws', unit: 'tokens', limit: 100, client: 'unknown' });
    vi.advanceTimersByTime(REFUSED_REQUEST_LOG_WINDOW_MS);
    expect(warnings).toHaveBeenCalledTimes(1);
  });
});
