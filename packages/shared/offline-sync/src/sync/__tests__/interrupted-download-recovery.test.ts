import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_SCHEMA_VERSION, runMigrations } from '../../db/migrations';
import {
  __resetDrainerStateForTests,
  beginGlobalPurge,
  setBackgrounded,
  setSigningOut,
} from '../../mutation-queue/drainer';
import { ensureMutationQueueTable } from '../../mutation-queue/schema';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { isScopeDownloadComplete } from '../checkpoints';
import { restoreBootstrapRetryBudget } from '../bootstrap-retry';
import { stampLocalUserId } from '../local-user-owner';
import { __resetSyncSchedulerStateForTests, startSyncScheduler, type SchedulerOptions } from '../sync-scheduler';

const scopeKey = 'kilter:1:5';
const queryClient = { invalidateQueries: vi.fn() };
const drain = vi.fn(async () => {});
let database: TestSqliteDb;
let stop: () => void;
let foreground: () => void;
let online: boolean;
let enabled: string[];

async function fetchTail<Result>(query: string): Promise<Result> {
  const field = query.match(/\{\s*(sync[A-Za-z]+)\(/)?.[1];
  if (!field) {
    throw new Error('Unexpected sync query');
  }
  const cursor = { updatedAt: '1970-01-01T00:00:00.000Z', syncSeq: '0' };
  const rows = field === 'syncDeletions' ? { deletions: [] } : { documents: [] };
  return { [field]: { ...rows, cursor, hasMore: false } } as Result;
}

async function start(options: SchedulerOptions = {}) {
  stop = startSyncScheduler(
    database,
    queryClient,
    fetchTail,
    () => enabled,
    drain,
    {
      subscribeForeground(callback) {
        foreground = callback;
        return () => {};
      },
      subscribeConnectivity: () => () => {},
    },
    { requireOwnedDatabase: true, isOnline: () => online, ...options },
  );
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(async () => {
  vi.useFakeTimers();
  drain.mockClear();
  enabled = [scopeKey];
  online = true;
  database = createTestDatabase();
  await runMigrations(database);
  await ensureMutationQueueTable(database);
  await stampLocalUserId(database, 'climber');
});

afterEach(() => {
  stop?.();
  __resetSyncSchedulerStateForTests();
  __resetDrainerStateForTests();
  database.close();
  vi.useRealTimers();
});

describe('interrupted catalogue recovery', () => {
  it('holds automatic boards before manifest or paging and resumes on an unmetered wake', async () => {
    let metered = true;
    const fetchManifest = vi.fn(async () => null);
    const lifecycle = vi.fn();
    await start({
      viewerUserId: 'climber',
      snapshotSource: { fetchManifest, downloadArtifact: vi.fn(), deleteArtifact: vi.fn() },
      getScopeDownloadContext: () => ({ requestId: 'auto', attemptId: 'first' }),
      onScopeDownloadLifecycle: lifecycle,
      shouldDeferDownload: () => metered,
    });
    expect(fetchManifest).not.toHaveBeenCalled();
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);
    expect(lifecycle).toHaveBeenCalledWith(expect.objectContaining({ state: 'deferred', reason: 'metered' }));
    expect(lifecycle.mock.calls.some(([event]) => event.state === 'started')).toBe(false);
    expect(drain).toHaveBeenCalledOnce();

    metered = false;
    foreground();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
    expect(lifecycle).toHaveBeenCalledWith(expect.objectContaining({ state: 'completed' }));
  });

  it('keeps a manual sibling moving without a snapshot source, then allows a confirmed retry', async () => {
    const manual = 'tension:1:7';
    enabled.push(manual);
    await start({ viewerUserId: 'climber', shouldDeferDownload: (key) => key === scopeKey });
    expect(await isScopeDownloadComplete(database, manual)).toBe(true);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);

    await restoreBootstrapRetryBudget(database, scopeKey);
    foreground();
    await vi.advanceTimersByTimeAsync(2000);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
  });

  it('does not fall through to a full paged crawl on a metered handoff during the manifest', async () => {
    let metered = false;
    const fetchManifest = vi.fn(async () => {
      metered = true;
      return null;
    });
    await start({
      viewerUserId: 'climber',
      snapshotSource: { fetchManifest, downloadArtifact: vi.fn(), deleteArtifact: vi.fn() },
      shouldDeferDownload: () => metered,
    });
    expect(fetchManifest).toHaveBeenCalledOnce();
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);
  });

  it('honors a confirmed retry even when the manifest returns on a different network', async () => {
    let metered = false;
    await restoreBootstrapRetryBudget(database, scopeKey);
    const fetchManifest = vi.fn(async () => {
      metered = true;
      return null;
    });
    await start({
      viewerUserId: 'climber',
      snapshotSource: { fetchManifest, downloadArtifact: vi.fn(), deleteArtifact: vi.fn() },
      shouldDeferDownload: () => metered,
    });
    expect(fetchManifest).toHaveBeenCalledOnce();
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
  });

  it('recovers a launch that could not resolve its viewer, without a progress listener or another trigger', async () => {
    const getViewerUserId = vi.fn(async (): Promise<string | undefined> => 'climber').mockResolvedValueOnce(undefined);
    const onCycleError = vi.fn();
    await start({ getViewerUserId, onCycleError });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(getViewerUserId).toHaveBeenCalledTimes(1);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(getViewerUserId).toHaveBeenCalledTimes(2);
    expect(onCycleError).not.toHaveBeenCalled();
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(drain).toHaveBeenCalledTimes(2);
  });

  it('resumes a latched transfer interruption and completes the same request once through paging', async () => {
    const builtAt = '2026-06-01T00:00:00.000Z';
    const stats = { watermarkUpdatedAt: builtAt, watermarkSyncSeq: '1', rowCount: 1 };
    const fetchManifest = vi
      .fn()
      .mockResolvedValueOnce({
        formatVersion: 2,
        generatedAt: builtAt,
        entries: [
          {
            boardType: 'kilter',
            layoutId: 1,
            key: 'kilter/1.db',
            url: 'https://example.test/kilter/1.db',
            bytes: 4096,
            contentEncoding: 'gzip',
            builtAt,
            schemaVersion: LATEST_SCHEMA_VERSION,
            tables: { board_climbs: stats, board_climb_stats: stats },
          },
        ],
      })
      .mockResolvedValue(null);
    const downloadArtifact = vi.fn(async () => {
      // The native rejection reaches JS after the app has already become active.
      setBackgrounded(true);
      setBackgrounded(false);
      throw new Error('The network connection was lost.');
    });
    const onProgress = vi.fn();
    const onScopeDownloadLifecycle = vi.fn();
    const onScopeDownloadComplete = vi.fn();
    let attempt = 0;
    await start({
      viewerUserId: 'climber',
      snapshotSource: { fetchManifest, downloadArtifact, deleteArtifact: vi.fn() },
      getScopeDownloadContext: () => ({ requestId: 'same', attemptId: String(++attempt) }),
      onProgress,
      onScopeDownloadLifecycle,
      onScopeDownloadComplete,
    });

    expect(downloadArtifact).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'idle', interrupted: true }));
    expect(onScopeDownloadComplete).not.toHaveBeenCalled();
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
    expect(onScopeDownloadComplete).toHaveBeenCalledTimes(1);
    expect(
      onScopeDownloadLifecycle.mock.calls.flatMap(([event]) => (event.state === 'completed' ? [event] : [])),
    ).toEqual([
      { scopeKey, state: 'completed', completionSource: 'download', context: { requestId: 'same', attemptId: '2' } },
    ]);
    expect(onProgress).toHaveBeenLastCalledWith({ phase: 'idle', currentTable: null, documentsProcessed: 0 });
  });

  it('retries after compaction during the bootstrap manifest read', async () => {
    const fetchManifest = vi
      .fn(async () => null)
      .mockImplementationOnce(async () => {
        beginGlobalPurge('compaction');
        return null;
      });
    await start({
      viewerUserId: 'climber',
      snapshotSource: { fetchManifest, downloadArtifact: vi.fn(), deleteArtifact: vi.fn() },
    });
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchManifest).toHaveBeenCalledTimes(2);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
  });

  it('does not poll or bypass ownership if the second pull is also refused', async () => {
    await start({ viewerUserId: 'different-owner' });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(drain).toHaveBeenCalledTimes(2);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(false);
  });

  it('replaces the pending retry even when it falls inside the foreground debounce', async () => {
    const getViewerUserId = vi.fn(async (): Promise<string | undefined> => 'climber').mockResolvedValueOnce(undefined);
    await start({ getViewerUserId });
    await vi.advanceTimersByTimeAsync(29_000);
    foreground();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(drain).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await isScopeDownloadComplete(database, scopeKey)).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(drain).toHaveBeenCalledTimes(2);
  });

  it.each(['background', 'offline', 'disabled', 'account reset', 'sign-out', 'stopped'])(
    'drops a pending wake after %s',
    async (change) => {
      await start();
      if (change === 'background') {
        setBackgrounded(true);
      }
      if (change === 'offline') {
        online = false;
      }
      if (change === 'disabled') {
        enabled = [];
      }
      if (change === 'account reset') {
        beginGlobalPurge();
      }
      if (change === 'sign-out') {
        setSigningOut(true);
        setSigningOut(false);
      }
      if (change === 'stopped') {
        stop();
      }
      await vi.advanceTimersByTimeAsync(60_000);
      expect(drain).toHaveBeenCalledTimes(1);
    },
  );
});
