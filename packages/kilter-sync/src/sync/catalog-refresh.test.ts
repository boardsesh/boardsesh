import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { KilterApiError } from '../api/errors';
import { catalogClimb, referencePull } from './__fixtures__/catalog';
import type { CatalogLayoutDefinition, CatalogProgress } from './catalog-control';
import type { CatalogPassArgs, KilterCatalogSummary, SyncKilterCatalogArgs } from './catalog-sync';

// The order of the steps and what stops the checkpoint. The SQL behind each step
// runs against Postgres in the backend's kilter-catalog-refresh test.
const mocks = vi.hoisted(() => ({
  fetchCatalogDelta: vi.fn(),
  loadCatalogLayouts: vi.fn(),
  runCatalogPass: vi.fn(),
  readCatalogProgress: vi.fn(),
  readStoredLayouts: vi.fn(),
  recordBaselineStart: vi.fn(),
  publishBaseline: vi.fn(),
  advanceCheckpoint: vi.fn(),
  saveCatalogSourceStats: vi.fn(),
  zeroMissingSources: vi.fn(),
  dropUnlinkedSources: vi.fn(),
  replayAllCatalogStats: vi.fn(),
  restampUnchangedStats: vi.fn(),
  recomputeMaterializedTotals: vi.fn(),
}));
vi.mock('../api/catalog-delta', () => ({ fetchCatalogDelta: mocks.fetchCatalogDelta }));
vi.mock('./catalog-layouts', () => ({ loadCatalogLayouts: mocks.loadCatalogLayouts }));
vi.mock('./catalog-sync', () => ({ runCatalogPass: mocks.runCatalogPass }));
vi.mock('./layout-resolver', () => ({ buildLayoutResolver: async () => ({ source: 'stored' }) }));
vi.mock('./stats-repair', () => ({ recomputeMaterializedTotals: mocks.recomputeMaterializedTotals }));
vi.mock('./catalog-source-stats', () => ({
  saveCatalogSourceStats: mocks.saveCatalogSourceStats,
  replayAllCatalogStats: mocks.replayAllCatalogStats,
  restampUnchangedStats: mocks.restampUnchangedStats,
}));
vi.mock('./catalog-source-removal', () => ({
  dropUnlinkedSources: mocks.dropUnlinkedSources,
  zeroMissingSources: mocks.zeroMissingSources,
}));
vi.mock('./catalog-control', () => ({
  readCatalogProgress: mocks.readCatalogProgress,
  readStoredLayouts: mocks.readStoredLayouts,
  recordBaselineStart: mocks.recordBaselineStart,
  publishBaseline: mocks.publishBaseline,
  advanceCheckpoint: mocks.advanceCheckpoint,
  withCatalogWriterLease: (
    args: SyncKilterCatalogArgs,
    work: (lease: { write: (callback: (db: unknown) => unknown) => unknown; signal: AbortSignal }) => unknown,
  ) => work({ write: (callback) => callback(args.db), signal: args.signal ?? new AbortController().signal }),
}));

const { CatalogBaselineBackoffError, INCREMENTAL_TIMEOUT_MS, syncKilterCatalog } = await import('./catalog-refresh');
const { catalogMappingVersion, mergeLayoutDefinitions } = await import('./catalog-plan');

const NOW = new Date('2026-12-25T07:08:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const receivedLayouts = {
  byBoardLayout: new Map([
    [1, ['27']],
    [8, ['17']],
  ]),
  allLayoutIds: new Set([1, 8]),
  layoutsUnmapped: 0,
  resolver: { source: 'received' },
  reference: referencePull(),
  receivedLayouts: referencePull().productLayouts,
};
const stored: CatalogLayoutDefinition[] = mergeLayoutDefinitions(receivedLayouts, []).definitions;
const mappingVersion = catalogMappingVersion(stored, []);

/** A published baseline from yesterday, refreshed 15 minutes ago in the same housekeeping window. */
function progress(overrides: Partial<NonNullable<CatalogProgress['coverage']>> = {}): CatalogProgress {
  return {
    baselineStartedAt: minutesAgo(26 * 60),
    coverage: {
      baselineCompletedAt: minutesAgo(24 * 60),
      confirmedThrough: minutesAgo(15),
      mappingVersion,
      ...overrides,
    },
  };
}
const housekeepingProgress = (overrides: Parameters<typeof progress>[0] = {}) =>
  progress({ confirmedThrough: minutesAgo(75), ...overrides });

const summary = (overrides: Partial<KilterCatalogSummary> = {}) =>
  ({ statsUpserted: 0, statsWritten: 0, climbsSeen: 0, skipsWriteFailed: false, ...overrides }) as KilterCatalogSummary;

const db = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as SyncKilterCatalogArgs['db'];
const run = (args: Partial<SyncKilterCatalogArgs> = {}) =>
  syncKilterCatalog({ db, tokenProvider: async () => 'token', mode: 'auto', ...args });
const passes = (): CatalogPassArgs[] => mocks.runCatalogPass.mock.calls.map(([args]) => args);
const wasFull = () => passes()[0]?.delta === undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.fetchCatalogDelta.mockResolvedValue([]);
  mocks.loadCatalogLayouts.mockResolvedValue(receivedLayouts);
  mocks.runCatalogPass.mockImplementation(async () => summary());
  mocks.readCatalogProgress.mockResolvedValue(progress());
  mocks.readStoredLayouts.mockResolvedValue(stored);
  mocks.zeroMissingSources.mockResolvedValue({ missing: 0, counted: 0, refused: false });
  mocks.dropUnlinkedSources.mockResolvedValue({ sent: 0, written: 0 });
  mocks.saveCatalogSourceStats.mockResolvedValue({ sent: 0, written: 0 });
  mocks.replayAllCatalogStats.mockResolvedValue({ sent: 0, written: 0 });
  mocks.restampUnchangedStats.mockResolvedValue({ sent: 0, written: 0 });
  mocks.recomputeMaterializedTotals.mockResolvedValue(0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('choosing full or incremental', () => {
  it('is full unless a caller asks for something else', async () => {
    await run({ mode: undefined });
    expect(wasFull()).toBe(true);
  });

  it('starts with a full import when none has finished', async () => {
    mocks.readCatalogProgress.mockResolvedValue({ baselineStartedAt: null, coverage: null });
    await run();
    expect(wasFull()).toBe(true);
    expect(mocks.publishBaseline).toHaveBeenCalledTimes(1);
  });

  it('waits instead of restarting an import that stopped an hour ago', async () => {
    mocks.readCatalogProgress.mockResolvedValue({ baselineStartedAt: minutesAgo(60), coverage: null });
    await expect(run()).rejects.toBeInstanceOf(CatalogBaselineBackoffError);
    expect(mocks.loadCatalogLayouts).not.toHaveBeenCalled();
  });

  it('repeats the full import weekly, but keeps refreshing while a stopped one is held back', async () => {
    const weekOld = progress({ baselineCompletedAt: minutesAgo(8 * 24 * 60) });
    mocks.readCatalogProgress.mockResolvedValue(weekOld);
    await run();
    expect(wasFull()).toBe(true);

    mocks.runCatalogPass.mockClear();
    mocks.readCatalogProgress.mockResolvedValue({ ...weekOld, baselineStartedAt: minutesAgo(60) });
    await run();
    expect(wasFull()).toBe(false);
  });

  it('imports in full when housekeeping finds a changed layout, reusing the layouts it just read', async () => {
    mocks.readCatalogProgress.mockResolvedValue(housekeepingProgress({ mappingVersion: 'older' }));
    await run();
    expect(wasFull()).toBe(true);
    expect(mocks.loadCatalogLayouts).toHaveBeenCalledTimes(1);
  });

  it('never turns an explicit incremental request into a full import', async () => {
    mocks.readCatalogProgress.mockResolvedValue({ baselineStartedAt: null, coverage: null });
    await expect(run({ mode: 'incremental' })).rejects.toThrow('one finished full import first');
    mocks.readCatalogProgress.mockResolvedValue(
      housekeepingProgress({ baselineCompletedAt: minutesAgo(30 * 24 * 60), mappingVersion: 'older' }),
    );
    await run({ mode: 'incremental' });
    expect(wasFull()).toBe(false);
    await expect(run({ mode: 'incremental', layoutUuids: ['27'] })).rejects.toThrow('limited to some layouts');
  });
});

describe('an incremental refresh', () => {
  it('moves the checkpoint to when it asked, even when nothing changed', async () => {
    mocks.fetchCatalogDelta.mockImplementation(async () => {
      vi.setSystemTime(NOW.getTime() + 60_000);
      return [];
    });
    await run();
    expect(mocks.fetchCatalogDelta.mock.calls.map(([, query]) => query.lastUpdatedAt)).toEqual([
      '2026-12-25T06:48:00.000Z',
      '2026-12-25T06:48:00.000Z',
    ]);
    expect(mocks.advanceCheckpoint).toHaveBeenCalledWith(expect.any(Function), NOW);
    expect(mocks.publishBaseline).not.toHaveBeenCalled();
    expect(passes()).toHaveLength(1);
    expect(passes()[0].housekeeping).toBe(false);
    expect(mocks.loadCatalogLayouts).not.toHaveBeenCalled();
  });

  it('writes counts as confirmed at the request, able to lower them', async () => {
    const onTelemetry = vi.fn();
    mocks.fetchCatalogDelta.mockResolvedValueOnce([
      { climb: catalogClimb(), stat: null },
      { climb: catalogClimb({ productLayoutUuid: 'new-layout' }), stat: null },
    ]);
    mocks.runCatalogPass.mockImplementation(async (args: CatalogPassArgs) => {
      await args.applyStats([]);
      return summary({ statsWritten: 3 });
    });
    await run({ onTelemetry });
    expect([...(passes()[0].delta?.keys() ?? [])]).toEqual(['27']);
    expect(mocks.saveCatalogSourceStats.mock.calls[0][3]).toEqual({
      policy: 'authoritative',
      confirmedAt: NOW.toISOString(),
    });
    expect(onTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'incremental',
        housekeeping: false,
        deltaRows: 2,
        unknownLayoutRows: 1,
        changedRows: 3,
        checkpointAgeMs: 15 * 60_000,
      }),
    );
  });

  it('adds the reference data and restamp on a housekeeping run', async () => {
    mocks.readCatalogProgress.mockResolvedValue(housekeepingProgress());
    await run();
    expect(passes()[0]).toMatchObject({ housekeeping: true, layouts: { resolver: { source: 'received' } } });
    expect(mocks.dropUnlinkedSources).toHaveBeenCalledTimes(1);
    expect(mocks.restampUnchangedStats).toHaveBeenCalledTimes(1);
    expect(mocks.advanceCheckpoint).toHaveBeenCalledTimes(1);
  });

  it('carries on with the saved layouts when PowerSync is down, and says so', async () => {
    const outage = new KilterApiError('powersync', 'stream ended early');
    mocks.readCatalogProgress.mockResolvedValue(housekeepingProgress());
    mocks.loadCatalogLayouts.mockRejectedValue(outage);
    const onStepError = vi.fn();
    await run({ onStepError });
    expect(onStepError).toHaveBeenCalledWith(outage);
    expect(passes()[0]).toMatchObject({
      housekeeping: true,
      layouts: { resolver: { source: 'stored' }, reference: null },
    });
    expect(mocks.advanceCheckpoint).toHaveBeenCalledTimes(1);
  });

  it('hands a rate limit on the reference data to the runner', async () => {
    mocks.readCatalogProgress.mockResolvedValue(housekeepingProgress());
    mocks.loadCatalogLayouts.mockRejectedValue(new KilterApiError('rate_limited', 'slow down', 429, 3_600_000));
    await expect(run()).rejects.toMatchObject({ retryAfterMs: 3_600_000 });
    expect(mocks.runCatalogPass).not.toHaveBeenCalled();
  });

  it.each(['fetchCatalogDelta', 'runCatalogPass', 'restampUnchangedStats'] as const)(
    'leaves the checkpoint when %s fails',
    async (step) => {
      mocks.readCatalogProgress.mockResolvedValue(housekeepingProgress());
      mocks[step].mockRejectedValue(new KilterApiError('network', `${step} failed`));
      await expect(run()).rejects.toThrow(`${step} failed`);
      expect(mocks.advanceCheckpoint).not.toHaveBeenCalled();
    },
  );

  it('leaves the checkpoint when skipped climbs could not be recorded', async () => {
    mocks.runCatalogPass.mockResolvedValue(summary({ skipsWriteFailed: true }));
    await expect(run()).rejects.toThrow('keeping the checkpoint');
    expect(mocks.advanceCheckpoint).not.toHaveBeenCalled();
  });

  it('renews a rejected token once', async () => {
    mocks.fetchCatalogDelta.mockRejectedValueOnce(new KilterApiError('unauthorized', 'expired', 401));
    const tokenProvider = vi.fn().mockResolvedValueOnce('expired').mockResolvedValue('renewed');
    await run({ tokenProvider });
    expect(mocks.fetchCatalogDelta.mock.calls.map(([token]) => token)).toEqual(['expired', 'renewed', 'renewed']);
    expect(tokenProvider).toHaveBeenCalledTimes(2);
  });

  it('gives up after half an hour with a retryable error', async () => {
    mocks.fetchCatalogDelta.mockImplementation(
      (_token: string, _query: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    const refused = expect(run()).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(INCREMENTAL_TIMEOUT_MS);
    await refused;
    expect(mocks.advanceCheckpoint).not.toHaveBeenCalled();
  });

  it('stops with the reason of a lost attempt', async () => {
    const attempt = new AbortController();
    const reason = new Error('attempt lost');
    mocks.runCatalogPass.mockImplementation(async () => {
      attempt.abort(reason);
      return summary();
    });
    await expect(run({ signal: attempt.signal })).rejects.toBe(reason);
    expect(mocks.advanceCheckpoint).not.toHaveBeenCalled();
  });
});

describe('a full import', () => {
  const full = (args: Partial<SyncKilterCatalogArgs> = {}) => run({ mode: 'full', ...args });

  it('closes with a change request, then publishes what that confirmed', async () => {
    mocks.runCatalogPass.mockImplementationOnce(async (args: CatalogPassArgs) => {
      await args.applyStats([]);
      args.onServedStats?.([{ climbUuid: 'ABC', angle: 40 } as never]);
      args.onClimbsRead?.(new Set(['abc']));
      vi.setSystemTime(NOW.getTime() + 80 * 60_000);
      return summary({ climbsSeen: 5 });
    });
    mocks.runCatalogPass.mockImplementationOnce(async (args: CatalogPassArgs) => {
      args.onServedStats?.([{ climbUuid: 'def', angle: 45 } as never]);
      return summary({ climbsSeen: 2 });
    });
    const result = await full();

    const confirmedThrough = new Date(NOW.getTime() + 80 * 60_000);
    expect(mocks.recordBaselineStart).toHaveBeenCalledWith(expect.any(Function), NOW);
    expect(mocks.fetchCatalogDelta.mock.calls[0][1].lastUpdatedAt).toBe('2026-12-25T06:48:00.000Z');
    // Raise-only until every contribution is saved.
    expect(mocks.saveCatalogSourceStats.mock.calls[0][3]).toEqual({ policy: 'raise-only', confirmedAt: null });
    expect(mocks.zeroMissingSources.mock.calls[0][2]).toEqual({
      servedKeys: new Set(['abc|40', 'def|45']),
      readClimbs: new Set(['abc']),
    });
    expect(mocks.replayAllCatalogStats.mock.calls[0][2]).toBe(confirmedThrough.toISOString());
    expect(mocks.publishBaseline).toHaveBeenCalledWith(expect.any(Function), {
      layouts: stored,
      mappingVersion,
      confirmedThrough,
    });
    const order = (step: keyof typeof mocks) => mocks[step].mock.invocationCallOrder[0];
    expect(order('zeroMissingSources')).toBeLessThan(order('dropUnlinkedSources'));
    expect(order('dropUnlinkedSources')).toBeLessThan(order('replayAllCatalogStats'));
    expect(order('replayAllCatalogStats')).toBeLessThan(order('recomputeMaterializedTotals'));
    expect(order('recomputeMaterializedTotals')).toBeLessThan(order('publishBaseline'));
    expect(result.climbsSeen).toBe(7);
  });

  it('asks for changes from its own start when there is no checkpoint to continue from', async () => {
    mocks.readCatalogProgress.mockResolvedValue({ baselineStartedAt: null, coverage: null });
    await full();
    expect(mocks.fetchCatalogDelta.mock.calls[0][1].lastUpdatedAt).toBe('2026-12-25T07:03:00.000Z');
  });

  it('still finishes, without publishing, when the closing change request fails', async () => {
    const outage = new KilterApiError('http', 'delta endpoint returned 500', 500);
    mocks.fetchCatalogDelta.mockRejectedValue(outage);
    const onStepError = vi.fn();
    await expect(full({ onStepError })).resolves.toBeDefined();
    expect(onStepError).toHaveBeenCalledWith(outage);
    expect(mocks.replayAllCatalogStats.mock.calls[0][2]).toBe(NOW.toISOString());
    expect(mocks.publishBaseline).not.toHaveBeenCalled();
  });

  it('does not publish while a layout it read has no known edges', async () => {
    mocks.readStoredLayouts.mockResolvedValue([]);
    mocks.loadCatalogLayouts.mockResolvedValue({ ...receivedLayouts, receivedLayouts: [] });
    const onStepError = vi.fn();
    await full({ onStepError });
    expect(onStepError.mock.calls[0][0].message).toContain('27, 17');
    expect(mocks.fetchCatalogDelta).not.toHaveBeenCalled();
    expect(mocks.publishBaseline).not.toHaveBeenCalled();
  });

  it('does not publish when skipped climbs could not be recorded', async () => {
    mocks.runCatalogPass.mockResolvedValueOnce(summary({ skipsWriteFailed: true }));
    await full();
    expect(mocks.publishBaseline).not.toHaveBeenCalled();
  });

  it('reports a suspiciously short answer and keeps the counts', async () => {
    mocks.zeroMissingSources.mockResolvedValue({ missing: 90_000, counted: 400_000, refused: true });
    const onStepError = vi.fn();
    await full({ onStepError });
    expect(onStepError.mock.calls[0][0].message).toContain('90000 of 400000');
  });

  it.each(['runCatalogPass', 'replayAllCatalogStats'] as const)('publishes nothing when %s fails', async (step) => {
    mocks[step].mockRejectedValue(new Error(`${step} failed`));
    await expect(full()).rejects.toThrow(`${step} failed`);
    expect(mocks.publishBaseline).not.toHaveBeenCalled();
  });

  it('leaves the baseline and every total alone when limited to some layouts', async () => {
    await full({ layoutUuids: ['27'] });
    expect(passes()).toHaveLength(1);
    for (const step of [
      'recordBaselineStart',
      'fetchCatalogDelta',
      'zeroMissingSources',
      'dropUnlinkedSources',
      'replayAllCatalogStats',
      'publishBaseline',
    ] as const) {
      expect(mocks[step]).not.toHaveBeenCalled();
    }
  });
});
