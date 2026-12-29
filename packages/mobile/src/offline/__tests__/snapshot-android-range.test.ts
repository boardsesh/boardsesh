import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARTIFACT_SCHEMA_VERSION,
  MAX_TRANSPORT_DOWNLOAD_FAILURES,
  classifyBootstrapFailure,
  classifySnapshotTransferFailure,
  isNetworkError,
  isScopeDownloadComplete,
  readBootstrapRetryState,
  runMigrations,
  stampLocalUserId,
  type GraphQLFetch,
  type SnapshotManifestEntry,
} from '@boardsesh/offline-sync';
import { createTestDatabase } from '@boardsesh/offline-sync/testing';
import { reachability, state } from './snapshot-source-file-system';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../../lib/env', () => ({ SNAPSHOT_BASE_URL: 'https://example.test/board-snapshots/v1' }));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
vi.mock('../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ deviceReachability: 'reachable', backend: 'reachable' }),
}));
vi.mock('../artifact-transfer-telemetry', () => ({ reportArtifactTransfer: vi.fn() }));

import { clearRetainedDownloadTasks, isDownloadTaskRetained } from '../download-task-retention';
import { requestDownload, resetDownloadLifecycle } from '../download-lifecycle';
import { pullSync } from '../offline-sync-adapter';
import { mobileSnapshotSource } from '../snapshot-source';

const scopeKey = 'kilter:1:5';
const builtAt = '2026-06-01T00:00:00.000Z';
const watermark = { watermarkUpdatedAt: builtAt, watermarkSyncSeq: '1', rowCount: 1 };
const entry: SnapshotManifestEntry = {
  boardType: 'kilter',
  layoutId: 1,
  key: 'board-snapshots/v1/kilter/1/2026-06-01.db',
  url: 'https://example.test/kilter-1.db',
  bytes: 1024,
  contentEncoding: 'gzip',
  builtAt,
  schemaVersion: ARTIFACT_SCHEMA_VERSION,
  privacyVersion: 1,
  tables: { board_climbs: watermark, board_climb_stats: watermark },
};

reachability.isRetainedByApp = isDownloadTaskRetained;
afterEach(() => {
  resetDownloadLifecycle();
  clearRetainedDownloadTasks();
  state.taskCalls = [];
  state.downloadError = null;
  state.files.clear();
});

// Expo Android's processDownloadResponse wraps the status. Its onResponse
// catch wraps the exception again, then ExpoModulesCore decorates the message.
const rangeResponse = 'Unable to download a file: HTTP 416';
const wrappedRangeResponse = `Unable to download a file: ${rangeResponse}`;
const nativeRejection = `Call to function 'FileSystemDownloadTask.start' has been rejected.\n→ Caused by: ${wrappedRangeResponse}`;

describe('Android snapshot range responses', () => {
  it.each([rangeResponse, wrappedRangeResponse, nativeRejection])(
    'preserves the Expo rejection through the adapter: %s',
    async (message) => {
      const cause = new Error(message);
      state.downloadError = cause;
      const rejection = await mobileSnapshotSource.downloadArtifact(entry).catch((error: unknown) => error);
      expect(classifySnapshotTransferFailure(rejection)).toEqual({
        reason: 'http-range',
        retryable: true,
        expected: false,
      });
      expect(rejection).toMatchObject({ name: 'SnapshotTransferError', cause });
      expect(isNetworkError(rejection)).toBe(false);
      expect(state.taskCalls).toMatchObject([{ sessionType: 'foreground' }]);
    },
  );

  it.each([
    'HTTP 416',
    'Unable to download a file: HTTP 404',
    'Unable to download a file: HTTP 503',
    rangeResponse + '0',
    rangeResponse + ' bytes',
  ])('does not retry an unrelated message as a range response: %s', (message) => {
    const cause = new Error(message);
    expect(classifySnapshotTransferFailure(cause)).toBeNull();
    expect(classifyBootstrapFailure({ cause, stage: 'download' })).toBe('structural-device');
  });

  it('waits for cooldowns, stops at the transport cap and completes through paging', async () => {
    const db = createTestDatabase();
    const queryClient = new QueryClient();
    try {
      await runMigrations(db);
      await stampLocalUserId(db, 'owner');
      requestDownload(scopeKey, 'toggle');
      state.downloadError = new Error(nativeRejection);
      const onScopeDownloadComplete = vi.fn();
      const onSnapshotBootstrapError = vi.fn();
      const emptyPage = { documents: [], deletions: [], cursor: { updatedAt: builtAt, syncSeq: '1' }, hasMore: false };
      const fetch: GraphQLFetch = async <Result>(query: string) => {
        const field = query.match(/\b(sync[A-Za-z]+)\(/)?.[1];
        if (!field) {
          throw new Error('Expected a sync query');
        }
        return { [field]: emptyPage } as Result;
      };
      let now = Date.parse(builtAt);
      const pull = () =>
        pullSync(db, queryClient, fetch, {
          viewerUserId: 'owner',
          enabledBoards: [scopeKey],
          snapshotSource: {
            ...mobileSnapshotSource,
            fetchManifest: async () => ({ formatVersion: 2, generatedAt: builtAt, entries: [entry] }),
          },
          onSnapshotBootstrapError,
          onScopeDownloadComplete,
          now: () => now,
          random: () => 0,
        });
      for (let attempt = 1; attempt <= MAX_TRANSPORT_DOWNLOAD_FAILURES; attempt += 1) {
        await pull();
        const { state: retry } = await readBootstrapRetryState(db, scopeKey, { now, random: () => 0 }, false);
        expect(retry).toMatchObject({ transportFailures: attempt, structuralFailures: 0, backgroundPauses: 0 });
        expect(retry.retryAfter).toBeGreaterThan(now);
        await pull();
        expect(state.taskCalls).toHaveLength(attempt);
        now = retry.retryAfter!;
      }
      await pull();
      expect(state.taskCalls).toHaveLength(MAX_TRANSPORT_DOWNLOAD_FAILURES);
      expect(onSnapshotBootstrapError).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'http-range', expected: false, aborted: false }),
      );
      expect(onScopeDownloadComplete).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ scopeKey, method: 'paged' }),
      );
      expect(await isScopeDownloadComplete(db, scopeKey)).toBe(true);
    } finally {
      queryClient.clear();
      db.close();
    }
  });
});
