import { describe, it, expect, vi, beforeEach } from 'vitest';
import { state, reachability } from './snapshot-source-file-system';

vi.mock('../../lib/env', () => ({
  SNAPSHOT_BASE_URL: 'https://example.test/board-snapshots/v1',
}));

// The strategy resolver reads Platform.OS. RN's real entry is Flow source that
// Rolldown's scan cannot parse, so it is stubbed here the way
// offline-sync-adapter.test.ts does.
const platformState = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' }));
vi.mock('react-native', () => ({ Platform: platformState }));

const reportHandledError = vi.fn();
vi.mock('../../lib/error-reporting', () => ({
  reportHandledError: (...args: unknown[]) => reportHandledError(...args),
}));

// Mocked wholesale: the real module reaches offline-sync-adapter for the cached
// NetInfo verdict, which drags NetInfo and the whole scheduler into this graph.
const reportArtifactTransfer = vi.fn();
vi.mock('../artifact-transfer-telemetry', () => ({
  reportArtifactTransfer: (...args: unknown[]) => reportArtifactTransfer(...args),
}));

import { mobileSnapshotSource, SNAPSHOT_MANIFEST_FETCH_TIMEOUT_MS } from '../snapshot-source';
import {
  clearRetainedDownloadTasks,
  DOWNLOAD_TASK_RETENTION_MS,
  isDownloadTaskRetained,
} from '../download-task-retention';
import {
  setBackgrounded,
  SnapshotArtifactTruncatedError,
  SnapshotBackgroundTransferInterruptedError,
  SnapshotTransferError,
  SnapshotPermanentMissError,
  classifySnapshotTransferFailure,
  type SnapshotManifestEntry,
} from '@boardsesh/offline-sync';

const ENTRY: SnapshotManifestEntry = {
  boardType: 'kilter',
  layoutId: 8,
  key: 'board-snapshots/v1/kilter/8/2026-06-01.db',
  url: 'https://example.test/artifacts/kilter-8.db',
  bytes: 1_000_000,
  contentEncoding: 'gzip',
  builtAt: '2026-06-01T00:00:00.000Z',
  schemaVersion: 1,
  tables: {
    board_climbs: { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 100 },
    board_climb_stats: { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 100 },
  },
};

const GZIP_BYTES = new Uint8Array([0x1f, 0x8b, 0x08, 0x00]);
const PLAIN_SQLITE_BYTES = new Uint8Array([0x53, 0x51, 0x4c, 0x69]); // "SQLi" — not gzip magic

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function brokenJsonResponse(status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new Error('bad json');
    },
  } as unknown as Response;
}

// The fake's garbage collector asks the app whether it still holds the handle.
reachability.isRetainedByApp = isDownloadTaskRetained;

/**
 * Re-imports the source with a fresh module graph, for the cases that need
 * module-init state (the platform-pinned download strategy) recomputed.
 *
 * `vi.resetModules()` also mints a fresh retention registry, so the probe is
 * repointed at it for the duration — otherwise the fake's collector would ask
 * the stale registry, be told the handle is unreferenced, and fail the test
 * with a use-after-free the app never had.
 */
async function withFreshSnapshotSource<T>(run: (source: typeof mobileSnapshotSource) => Promise<T>): Promise<T> {
  vi.resetModules();
  const { mobileSnapshotSource: freshSource } = await import('../snapshot-source');
  const freshRetention = await import('../download-task-retention');
  const previousProbe = reachability.isRetainedByApp;
  reachability.isRetainedByApp = freshRetention.isDownloadTaskRetained;
  try {
    return await run(freshSource);
  } finally {
    reachability.isRetainedByApp = previousProbe;
    freshRetention.clearRetainedDownloadTasks();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  setBackgrounded(false);
  // Retained handles and their pending 30-second timers are module state; a
  // leftover from the previous test would make the next one's GC a no-op.
  clearRetainedDownloadTasks();
  platformState.OS = 'ios';
  state.availableDiskSpace = 10_000_000_000;
  state.createdDirectories = [];
  state.downloadProgressFrames = [];
  state.createDirectoryError = null;
  state.downloadCalls = [];
  state.downloadError = null;
  state.downloadBytes = PLAIN_SQLITE_BYTES;
  state.streamChunks = null;
  state.readError = null;
  state.deletedUris = [];
  state.files.clear();
  state.taskCalls = [];
  state.taskReleases = 0;
  state.releasesDuringNativeTeardown = 0;
  state.garbageCollectedTasks = 0;
  state.collectUnreachableTasks = [];
  state.taskResolvesNull = false;
  state.downloadedFileSize = null;
});

const ARTIFACT_URI = 'file://cache-root/board-snapshots/kilter-8-2026-06-01T00-00-00-000Z.db';
const SIDECAR_URI = `${ARTIFACT_URI}.complete`;

/** Seeds a retained artifact + its completeness sidecar, as a previous cycle would leave them. */
function seedRetainedArtifact(uri: string, builtAt: string, sizeBytes = 1_000): void {
  state.files.set(uri, { bytes: PLAIN_SQLITE_BYTES, text: null, size: sizeBytes, lastModified: 1 });
  state.files.set(`${uri}.complete`, { bytes: new Uint8Array(), text: builtAt, size: builtAt.length, lastModified: 1 });
}

describe('fetchManifest', () => {
  it('excludes old public artifacts and accepts only privacy-safe manifest entries', async () => {
    const protectedEntry = { ...ENTRY, privacyVersion: 1 };
    const manifestBody = {
      formatVersion: 2,
      generatedAt: '2026-06-01T00:00:00.000Z',
      entries: [ENTRY, protectedEntry],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(manifestBody)),
    );
    const result = await mobileSnapshotSource.fetchManifest();
    expect(result).toEqual({ ...manifestBody, entries: [protectedEntry] });
    vi.unstubAllGlobals();
  });

  it('fetches the manifest URL with cache: no-store and returns the parsed JSON on 200', async () => {
    const manifestBody = { formatVersion: 2, generatedAt: '2026-06-01T00:00:00.000Z', entries: [] };
    const fetchMock = vi.fn(async () => jsonResponse(manifestBody));
    vi.stubGlobal('fetch', fetchMock);

    const result = await mobileSnapshotSource.fetchManifest();

    expect(fetchMock).toHaveBeenCalledWith('https://example.test/board-snapshots/v1/manifest.json', {
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
    expect(result).toEqual(manifestBody);
    vi.unstubAllGlobals();
  });

  it('returns null on a 404 response (treated as "not published yet")', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({}, 404)),
    );

    await expect(mobileSnapshotSource.fetchManifest()).resolves.toBeNull();
    vi.unstubAllGlobals();
  });

  it('throws on non-404 HTTP failures so the engine retries the manifest path', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({}, 500)),
    );

    await expect(mobileSnapshotSource.fetchManifest()).rejects.toThrow('HTTP 500');
    vi.unstubAllGlobals();
  });

  it('throws for unparseable JSON so the engine retries the manifest path', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => brokenJsonResponse()),
    );

    await expect(mobileSnapshotSource.fetchManifest()).rejects.toThrow();
    vi.unstubAllGlobals();
  });

  it('lets a network/transport error throw (the engine counts it as a bootstrap attempt)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network request failed');
      }),
    );

    await expect(mobileSnapshotSource.fetchManifest()).rejects.toThrow('network request failed');
    vi.unstubAllGlobals();
  });

  it('aborts a manifest request that hangs so the scheduler can retry', async () => {
    vi.useFakeTimers();
    try {
      const onAbort = vi.fn();
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, options?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () => {
                onAbort();
                reject(new Error('manifest request aborted'));
              });
            }),
        ),
      );

      const request = mobileSnapshotSource.fetchManifest();
      const rejection = expect(request).rejects.toThrow('manifest request aborted');
      await vi.advanceTimersByTimeAsync(SNAPSHOT_MANIFEST_FETCH_TIMEOUT_MS - 1);
      expect(onAbort).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(onAbort).toHaveBeenCalledTimes(1);
      await rejection;
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('downloadArtifact', () => {
  it('throws a descriptive error without downloading when free disk space is below the gzip safety multiple of entry.bytes (issue #4106: this used to swallow to null)', async () => {
    state.availableDiskSpace = ENTRY.bytes * 2; // well under the 6x safety multiplier

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/insufficient disk space/);
    expect(state.downloadCalls).toHaveLength(0);
  });

  it('allows identity artifacts with the lower identity safety multiple', async () => {
    state.availableDiskSpace = ENTRY.bytes * 3;
    // An identity entry's `bytes` IS the decoded size, so it also gates on it.
    state.downloadedFileSize = ENTRY.bytes;
    const identityEntry: SnapshotManifestEntry = { ...ENTRY, contentEncoding: 'identity' };

    const result = await mobileSnapshotSource.downloadArtifact(identityEntry);

    expect(result).not.toBeNull();
    expect(state.downloadCalls).toHaveLength(1);
  });

  it('downloads to the cache directory idempotently and returns a plain filesystem path (no file:// scheme)', async () => {
    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.createdDirectories).toEqual([
      { path: 'cache-root/board-snapshots', options: { intermediates: true, idempotent: true } },
    ]);
    expect(state.downloadCalls).toEqual([{ url: ENTRY.url, idempotent: true, hasOnProgress: false, hasSignal: false }]);
    expect(result).not.toBeNull();
    expect(result?.filePath.startsWith('file://')).toBe(false);
    expect(result?.filePath).toContain('kilter-8-2026-06-01T00-00-00-000Z.db');
  });

  it('omits the onProgress option when a direct caller does not ask for it', async () => {
    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.downloadCalls).toEqual([{ url: ENTRY.url, idempotent: true, hasOnProgress: false, hasSignal: false }]);
  });

  it('forwards platform byte frames and maps a non-positive totalBytes to null', async () => {
    // Android gunzips transparently, so contentLength() is -1 while the write
    // loop counts decoded bytes. The engine needs null, not -1.
    state.downloadProgressFrames = [
      { bytesWritten: 1_000, totalBytes: -1 },
      { bytesWritten: 2_000, totalBytes: 0 },
      { bytesWritten: 3_000, totalBytes: 4_000 },
    ];
    const frames: Array<{ bytesWritten: number; totalBytes: number | null }> = [];

    await mobileSnapshotSource.downloadArtifact(ENTRY, { onProgress: (frame) => frames.push(frame) });

    expect(state.downloadCalls).toEqual([{ url: ENTRY.url, idempotent: true, hasOnProgress: true, hasSignal: false }]);
    expect(frames).toEqual([
      { bytesWritten: 1_000, totalBytes: null },
      { bytesWritten: 2_000, totalBytes: null },
      { bytesWritten: 3_000, totalBytes: 4_000 },
    ]);
  });

  it('requires exactly (decoded + wire + slack) free bytes when the manifest carries uncompressedBytes', async () => {
    // The old 6x guess demanded ~6 MB to download this 1 MB artifact. The exact
    // figure is 3 MB decoded + 1 MB wire + 32 MB slack.
    const withDecodedSize: SnapshotManifestEntry = { ...ENTRY, uncompressedBytes: 3_000_000 };
    const exactRequirement = 3_000_000 + ENTRY.bytes + 32 * 1024 * 1024;
    state.downloadedFileSize = 3_000_000;

    state.availableDiskSpace = exactRequirement - 1;
    await expect(mobileSnapshotSource.downloadArtifact(withDecodedSize)).rejects.toThrow(/insufficient disk space/);
    expect(state.downloadCalls).toHaveLength(0);

    state.availableDiskSpace = exactRequirement;
    await expect(mobileSnapshotSource.downloadArtifact(withDecodedSize)).resolves.not.toBeNull();
  });

  it('falls back to the coarse multiplier for an entry built before uncompressedBytes existed', async () => {
    expect(ENTRY.uncompressedBytes).toBeUndefined();
    state.availableDiskSpace = ENTRY.bytes * 5; // under the 6x gzip multiplier

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/insufficient disk space/);
  });

  it('throws a descriptive error wrapping the underlying cause when the download itself fails (issue #4106: this used to swallow to null)', async () => {
    state.downloadError = new Error('boom');

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/transfer failed.*boom/);
  });

  it('keeps the original download exception as `cause` so the transport classifier can see it (issue #4238)', async () => {
    // expo-file-system throws UnableToDownloadException("The request timed out.")
    // for an offline user. Interpolating it into the message reads fine in
    // Sentry's title but is invisible to isNetworkError, which walks `.cause`.
    const downloadError = Object.assign(new Error('The request timed out.'), {
      name: 'UnableToDownloadException',
    });
    state.downloadError = downloadError;

    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).cause).toBe(downloadError);
  });

  it('turns cannot-decode-raw-data from a background task into a typed transport error without AppState evidence', async () => {
    const downloadError = new Error("The operation couldn't be completed. cannot decode raw data");
    state.downloadError = downloadError;

    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(SnapshotBackgroundTransferInterruptedError);
    expect((rejection as Error).cause).toBe(downloadError);
    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        strategy: 'task-background',
        outcome: 'failed',
        backgroundedDuringTransfer: false,
      }),
    );
  });

  it('keeps cannot-decode-raw-data from a foreground task as an ordinary transfer failure', async () => {
    const downloadError = new Error("The operation couldn't be completed. cannot decode raw data");
    state.downloadError = downloadError;
    platformState.OS = 'android';

    const rejection = await withFreshSnapshotSource((foregroundSnapshotSource) =>
      foregroundSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error),
    );

    expect(rejection).toBeInstanceOf(Error);
    expect(rejection).not.toBeInstanceOf(SnapshotBackgroundTransferInterruptedError);
    expect((rejection as Error).message).toMatch(/transfer failed.*cannot decode raw data/);
    expect((rejection as Error).cause).toBe(downloadError);
    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        strategy: 'task-foreground',
        outcome: 'failed',
        backgroundedDuringTransfer: false,
      }),
    );
  });

  it.each(['无法解码原始数据', 'Decodieren der Rohdaten nicht möglich'])(
    'normalizes the observed localized background decoding failure: %s',
    async (description) => {
      const nativeCause = new Error(`Unable to download a file: ${description}`);
      state.downloadError = new Error('FileSystemDownloadTask.start rejected', { cause: nativeCause });
      const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

      expect(rejection).toBeInstanceOf(SnapshotBackgroundTransferInterruptedError);
      expect((rejection as Error).cause).toBe(state.downloadError);
      expect(classifySnapshotTransferFailure(rejection)).toEqual({
        reason: 'background-transfer-decode',
        retryable: true,
        expected: true,
      });
      expect(state.taskCalls).toHaveLength(1);
    },
  );

  it.each([
    'Connection reset',
    'Software caused connection abort',
    'Failed to connect to snapshots.boardsesh.com/104.21.81.90:443',
  ])('preserves an Android transport failure for the snapshot retry ladder: %s', async (description) => {
    const nativeCause = new Error(`Unable to download a file: ${description}`);
    state.downloadError = nativeCause;
    platformState.OS = 'android';
    const rejection = await withFreshSnapshotSource((foregroundSnapshotSource) =>
      foregroundSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error),
    );

    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).name).toBe('SnapshotTransferError');
    expect((rejection as Error).cause).toBe(nativeCause);
    expect(classifySnapshotTransferFailure(rejection)).toEqual({ reason: 'network', retryable: true, expected: true });
  });

  it('reports HTTP 416 without an immediate session retry, then permits a later fresh transfer', async () => {
    const nativeCause = new Error('Unable to download a file: server returned HTTP 416');
    state.downloadError = nativeCause;
    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(SnapshotTransferError);
    expect((rejection as Error).cause).toBe(nativeCause);
    expect(classifySnapshotTransferFailure(rejection)).toEqual({
      reason: 'http-range',
      retryable: true,
      expected: false,
    });
    expect(state.taskCalls).toHaveLength(1);
    expect(state.taskCalls[0].sessionType).toBe('background');

    state.downloadError = null;
    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).resolves.not.toBeNull();
    expect(state.taskCalls).toHaveLength(2);
  });

  it('keeps a missing artifact distinct while preserving its original native cause', async () => {
    const nativeCause = new Error('FileSystemFile.open: ENOENT (No such file or directory)');
    state.readError = nativeCause;
    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect((rejection as Error).cause).toBe(nativeCause);
    expect(classifySnapshotTransferFailure(rejection)).toEqual({
      reason: 'artifact-missing',
      retryable: false,
      expected: false,
    });
  });

  it('throws a descriptive error wrapping the underlying cause when the cache directory cannot be created', async () => {
    const createError = new Error('disk is read-only');
    state.createDirectoryError = createError;

    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect((rejection as Error).message).toMatch(/cache directory.*disk is read-only/);
    expect((rejection as Error).cause).toBe(createError);
    expect(state.downloadCalls).toHaveLength(0);
  });

  it('throws (rather than returning null) and deletes the partial file when the gzip sniff cannot read the body', async () => {
    // The last path that still returned a bare null, which is exactly the one
    // Sentry reported as `cause: null` at stage "download" (issue #4238).
    const readError = new Error('stream closed');
    state.downloadBytes = GZIP_BYTES;
    state.readError = readError;

    const rejection = await mobileSnapshotSource.downloadArtifact(ENTRY).catch((error: unknown) => error);

    expect((rejection as Error).message).toMatch(/could not verify artifact encoding/);
    expect((rejection as Error).cause).toBe(readError);
    expect(state.deletedUris).toHaveLength(1);
  });

  it('accepts a gzip-encoded entry whose downloaded bytes are already decompressed', async () => {
    state.downloadBytes = PLAIN_SQLITE_BYTES;

    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(result).not.toBeNull();
    expect(state.deletedUris).toHaveLength(0);
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  it('deletes the file, reports, and permanently misses when the body is STILL gzip-compressed', async () => {
    state.downloadBytes = GZIP_BYTES;

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(SnapshotPermanentMissError);

    expect(state.deletedUris).toHaveLength(1);
    expect(reportHandledError).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('still gzip-compressed') }),
      expect.objectContaining({
        tags: { source: 'offline-sync', kind: 'snapshot-bootstrap' },
        extra: expect.objectContaining({ boardType: 'kilter', layoutId: 8 }),
      }),
    );
  });

  it('still detects gzip when the stream yields an empty chunk, then a split header', async () => {
    // A ReadableStream may legally deliver empty or tiny chunks before real
    // data. An empty first read followed by the magic bytes split across two
    // chunks must still be recognised as an undecoded gzip body.
    state.streamChunks = [new Uint8Array([]), new Uint8Array([0x1f]), new Uint8Array([0x8b, 0x08])];

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(SnapshotPermanentMissError);
    expect(state.deletedUris).toHaveLength(1);
  });

  it('treats a sub-2-byte stream as not gzip (EOF before the header completes)', async () => {
    state.streamChunks = [new Uint8Array([]), new Uint8Array([0x1f])];

    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(result).not.toBeNull();
    expect(state.deletedUris).toHaveLength(0);
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  it('skips the gzip-magic check entirely for an identity-encoded entry', async () => {
    state.downloadBytes = GZIP_BYTES; // would fail the check if it ran
    state.downloadedFileSize = ENTRY.bytes;
    const identityEntry: SnapshotManifestEntry = { ...ENTRY, contentEncoding: 'identity' };

    const result = await mobileSnapshotSource.downloadArtifact(identityEntry);

    expect(result).not.toBeNull();
    expect(state.deletedUris).toHaveLength(0);
  });
});

// Which expo API moves the bytes (issue #4394). This test module stubs iOS, so
// every transfer must use a background DownloadTask; the pure strategy test
// separately pins Android to the foreground task arm.
describe('fixed download transport', () => {
  const DECODED = { ...ENTRY, uncompressedBytes: 3_000_000 };

  it('always drives a background URLSession task on iOS', async () => {
    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.downloadCalls).toEqual([{ url: ENTRY.url, idempotent: true, hasOnProgress: false, hasSignal: false }]);
    expect(state.taskCalls).toEqual([
      { url: ENTRY.url, sessionType: 'background', hasOnProgress: false, hasSignal: false },
    ]);
  });

  it('passes progress and cancellation through the permanent task path', async () => {
    const signal = new AbortController().signal;
    await mobileSnapshotSource.downloadArtifact(ENTRY, { onProgress: () => {}, signal });

    expect(state.downloadCalls).toEqual([{ url: ENTRY.url, idempotent: true, hasOnProgress: true, hasSignal: true }]);
    expect(state.taskCalls).toEqual([
      { url: ENTRY.url, sessionType: 'background', hasOnProgress: true, hasSignal: true },
    ]);
    expect(signal.aborted).toBe(false);
  });

  // Issue #5297. The handle used to be released in a `finally` on the tick
  // `downloadAsync()` settled, which runs iOS's `sharedObjectWillRelease()` →
  // an unguarded `downloadTask?.cancel()` on a task Foundation is already
  // tearing down. EXC_BAD_ACCESS, and the climber loses the whole ~100 MB
  // transfer. The fake turns that window into a throw, so a regression here
  // fails the transfer instead of passing quietly.
  it('never touches the native task handle on the tick the transfer settles', async () => {
    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(result).not.toBeNull();
    expect(state.releasesDuringNativeTeardown).toBe(0);
    expect(state.taskReleases).toBe(0);
  });

  it('leaves the handle alone on the throw path too, and still reports the failure', async () => {
    state.downloadError = new Error('boom');

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/transfer failed/);

    // The rejection must be the transport's, not a fault raised by our own
    // teardown — a released-handle crash would replace it.
    expect(state.releasesDuringNativeTeardown).toBe(0);
    expect(state.taskReleases).toBe(0);
  });

  it('cancels through the abort signal only, and expo guards that call', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY, { signal: controller.signal })).rejects.toThrow();

    // Not vacuous: the transfer really did reach the task transport.
    expect(state.taskCalls).toHaveLength(1);
    // Cancellation has exactly one owner: the signal expo wires to
    // `DownloadTask.cancel()`. We never add a second, unguarded one.
    expect(state.releasesDuringNativeTeardown).toBe(0);
    expect(state.taskReleases).toBe(0);
  });

  // Issue #5297, second door. Not calling `release()` does not keep the handle
  // alive: expo-modules-core 57.0.14 wires the registry's releaser into the C++
  // native state's destructor (SharedObjectRegistry.swift:127-135 →
  // SharedObject.cpp:18-20), and the JS object's native-state slot is that
  // state's only strong owner — the Swift pairings are weak. So a Hermes
  // collection runs the same unguarded `downloadTask?.cancel()`, and nothing
  // orders it after `didCompleteWithError`. The fake collects any handle the app
  // has stopped referencing, at the exact tick the promise settles.
  it('survives a garbage collection on the settling tick, when the native pointer is still live', async () => {
    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(result).not.toBeNull();
    // The window was open and the collector did run — it just found the handle
    // still referenced.
    expect(state.taskCalls).toHaveLength(1);
    expect(state.garbageCollectedTasks).toBe(0);
    expect(state.releasesDuringNativeTeardown).toBe(0);
  });

  it('keeps the handle reachable on the throw path, where the reject also beats finishTask', async () => {
    state.downloadError = new Error('boom');

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/transfer failed/);

    // The rejection is the transport's own, not a use-after-free raised by a
    // collection landing inside Foundation's teardown.
    expect(state.garbageCollectedTasks).toBe(0);
    expect(state.releasesDuringNativeTeardown).toBe(0);
  });

  it('lets the handle go once the delegate has certainly finished with it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await mobileSnapshotSource.downloadArtifact(ENTRY);
      // Past the drop of the native pointer AND past the retention window.
      await vi.advanceTimersByTimeAsync(DOWNLOAD_TASK_RETENTION_MS + 1);

      // Now a collection finds it — and finds nothing to cancel, because
      // `didCompleteWithError` nilled the pointer long ago.
      expect(state.collectUnreachableTasks).toHaveLength(1);
      for (const collect of state.collectUnreachableTasks) collect();

      expect(state.garbageCollectedTasks).toBe(1);
      expect(state.releasesDuringNativeTeardown).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('treats a task that resolves null as a failed transfer, not a silent success', async () => {
    // expo resolves null only for a PAUSED transfer, which we never request.
    state.taskResolvesNull = true;

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/ended without a file/);
  });

  it('reports the strategy it actually used on the transfer event', async () => {
    state.downloadedFileSize = DECODED.uncompressedBytes;

    await mobileSnapshotSource.downloadArtifact(DECODED);

    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ strategy: 'task-background', outcome: 'completed' }),
    );
  });
});

// The exact decoded-size gate (issue #4394): the manifest's `uncompressedBytes`
// is the SQLite file's own byte length, so a short body is provable — and it
// must be provable BEFORE the completeness sidecar is written.
describe('the exact decoded-size gate', () => {
  const DECODED_BYTES = 3_000_000;
  const WITH_DECODED_SIZE: SnapshotManifestEntry = { ...ENTRY, uncompressedBytes: DECODED_BYTES };

  it('deletes a short body, writes no sidecar, and throws SnapshotArtifactTruncatedError', async () => {
    state.downloadedFileSize = DECODED_BYTES - 1;

    const rejection = await mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(SnapshotArtifactTruncatedError);
    expect((rejection as Error).message).toMatch(/expected 3000000 bytes, got 2999999/);
    expect(state.files.has(ARTIFACT_URI)).toBe(false);
    expect(state.files.has(SIDECAR_URI)).toBe(false);
    expect(reportHandledError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'snapshot artifact size mismatch' }),
      expect.objectContaining({
        extra: expect.objectContaining({ expectedDecodedBytes: DECODED_BYTES, bytesOnDisk: DECODED_BYTES - 1 }),
      }),
    );
  });

  it('writes the sidecar exactly as before when the size matches', async () => {
    state.downloadedFileSize = DECODED_BYTES;

    const result = await mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE);

    expect(result).toEqual({ filePath: ARTIFACT_URI.replace('file://', '') });
    expect(state.files.get(SIDECAR_URI)?.text).toBe(ENTRY.builtAt);
  });

  it('skips the gate for an entry with no uncompressedBytes (a pre-#4311 manifest)', async () => {
    expect(ENTRY.uncompressedBytes).toBeUndefined();

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).resolves.not.toBeNull();
  });

  it('gates an identity-encoded entry on entry.bytes — there, bytes IS the decoded size', async () => {
    const identityEntry: SnapshotManifestEntry = { ...ENTRY, contentEncoding: 'identity' };
    state.downloadedFileSize = ENTRY.bytes - 10;

    await expect(mobileSnapshotSource.downloadArtifact(identityEntry)).rejects.toBeInstanceOf(
      SnapshotArtifactTruncatedError,
    );
  });

  it('keeps the gzip sniff WINNING over the size gate for a still-compressed body', async () => {
    // A still-compressed body is a permanent miss, not a short one: the two
    // spend different budgets and mean different things.
    state.downloadBytes = GZIP_BYTES;
    state.downloadedFileSize = DECODED_BYTES - 1;

    await expect(mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE)).rejects.toBeInstanceOf(
      SnapshotPermanentMissError,
    );
  });

  it.each([
    { reason: 'missing sidecar', stamp: null, size: DECODED_BYTES - 1 },
    { reason: 'wrong build', stamp: '2026-05-01T00:00:00.000Z', size: DECODED_BYTES },
    { reason: 'truncated body', stamp: ENTRY.builtAt, size: DECODED_BYTES - 1 },
  ])('reclaims the same build before checking space on restart ($reason)', async ({ stamp, size }) => {
    seedRetainedArtifact(ARTIFACT_URI, stamp ?? ENTRY.builtAt, size);
    if (!stamp) state.files.delete(SIDECAR_URI);
    // Exactly enough for a fresh transfer once the invalid file is gone.
    state.availableDiskSpace = DECODED_BYTES + ENTRY.bytes + 32 * 1024 * 1024 - size - (stamp?.length ?? 0);
    state.downloadedFileSize = DECODED_BYTES;

    const result = await mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE);

    expect(result?.reused).toBeUndefined();
    expect(state.downloadCalls).toHaveLength(1);
    expect(state.deletedUris).toContain(ARTIFACT_URI);
    expect(state.files.get(SIDECAR_URI)?.text).toBe(ENTRY.builtAt);
  });

  it('refuses if still short after cleanup and leaves other layouts untouched', async () => {
    const otherLayout = 'file://cache-root/board-snapshots/kilter-9-2026-06-01T00-00-00-000Z.db';
    seedRetainedArtifact(otherLayout, ENTRY.builtAt);
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt, DECODED_BYTES - 1);
    state.availableDiskSpace = 1;

    await expect(mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE)).rejects.toThrow(/insufficient disk space/);

    expect(state.deletedUris).toEqual([SIDECAR_URI, ARTIFACT_URI]);
    expect(state.files.has(otherLayout)).toBe(true);
    expect(state.files.has(`${otherLayout}.complete`)).toBe(true);
    expect(state.downloadCalls).toEqual([]);
    expect(reportArtifactTransfer).not.toHaveBeenCalled();
  });

  it('keeps a valid build until there is room for database growth and WAL, then reuses it', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt, DECODED_BYTES);
    state.availableDiskSpace = DECODED_BYTES + 32 * 1024 * 1024 - 1;
    await expect(mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE)).rejects.toThrow(/insufficient disk space/);
    expect(state.deletedUris).toEqual([]);

    state.availableDiskSpace += 1;
    const result = await mobileSnapshotSource.downloadArtifact(WITH_DECODED_SIZE);

    expect(result).toEqual({ filePath: ARTIFACT_URI.replace('file://', ''), reused: true });
    expect(state.downloadCalls).toEqual([]);
    expect(reportArtifactTransfer).not.toHaveBeenCalled();
  });
});

describe('superseded-partial sweep', () => {
  it('discards an older build BEFORE the free-space precheck that its bytes would fail', async () => {
    // Today a 271 MB stale partial sits in the cache until the NEXT download
    // succeeds — which it may not, because that partial counts against the
    // precheck. Sweeping first frees the space the new download needs.
    const stalePartial = 'file://cache-root/board-snapshots/kilter-8-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(stalePartial, '2026-05-01T00:00:00.000Z', 271_000_000);

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).resolves.not.toBeNull();

    expect(state.files.has(stalePartial)).toBe(false);
    expect(state.files.has(`${stalePartial}.complete`)).toBe(false);
  });

  it('sweeps the stale build even when the free-space precheck then refuses — the ordering is the point', async () => {
    const stalePartial = 'file://cache-root/board-snapshots/kilter-8-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(stalePartial, '2026-05-01T00:00:00.000Z', ENTRY.bytes);
    state.availableDiskSpace = 1;

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/insufficient disk space/);

    expect(state.files.has(stalePartial)).toBe(false);
    expect(state.files.has(`${stalePartial}.complete`)).toBe(false);
  });

  it('leaves a DIFFERENT layout alone — the sweep is per (board, layout)', async () => {
    const otherLayout = 'file://cache-root/board-snapshots/kilter-9-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(otherLayout, '2026-05-01T00:00:00.000Z');

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(otherLayout)).toBe(true);
  });

  it('never runs for a grades artifact, whose filename carries no board-layout prefix', async () => {
    const layoutArtifact = 'file://cache-root/board-snapshots/kilter-8-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(layoutArtifact, '2026-05-01T00:00:00.000Z');

    await mobileSnapshotSource.downloadGradesArtifact?.({
      key: 'board-snapshots/v1-gzip/kilter/8/2026-06-01-grades.db',
      url: 'https://example.test/artifacts/kilter-8-grades.db',
      bytes: 2_000_000,
      contentEncoding: 'gzip',
      builtAt: '2026-06-01T00:00:00.000Z',
      schemaVersion: 1,
      tables: {
        board_climb_grades: { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 900 },
      },
    });

    expect(state.files.has(layoutArtifact)).toBe(true);
  });
});

describe('Offline Artifact Transfer telemetry', () => {
  it('reports a completed layout transfer with its dimensions and no fabricated numbers', async () => {
    state.downloadProgressFrames = [{ bytesWritten: 1_000, totalBytes: -1 }];
    state.downloadedFileSize = 3_000_000;

    await mobileSnapshotSource.downloadArtifact({ ...ENTRY, uncompressedBytes: 3_000_000 }, { onProgress: () => {} });

    expect(reportArtifactTransfer).toHaveBeenCalledTimes(1);
    const report = reportArtifactTransfer.mock.calls[0][0] as Record<string, unknown>;
    expect(report).toMatchObject({
      strategy: 'task-background',
      artifact: 'layout',
      boardType: 'kilter',
      layoutId: 8,
      outcome: 'completed',
      wireBytes: ENTRY.bytes,
      expectedDecodedBytes: 3_000_000,
      bytesOnDisk: 3_000_000,
      backgroundedDuringTransfer: false,
      resumed: false,
      sizeMismatch: false,
    });
    expect(typeof report.wallMs).toBe('number');
    expect(typeof report.firstByteMs).toBe('number');
  });

  it('latches backgroundedDuringTransfer through the real teardown wiring, per transfer not per process', async () => {
    // The app pockets mid-transfer: the source's own onTeardown subscription
    // (not a second AppState listener) must record it on THIS transfer's event —
    // and the next transfer, run in the foreground, must not inherit the latch.
    state.downloadProgressFrames = [{ bytesWritten: 1_000, totalBytes: -1 }];
    try {
      await mobileSnapshotSource.downloadArtifact(ENTRY, { onProgress: () => setBackgrounded(true) });
    } finally {
      setBackgrounded(false);
    }

    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'completed', backgroundedDuringTransfer: true }),
    );

    reportArtifactTransfer.mockClear();
    await mobileSnapshotSource.downloadArtifact({ ...ENTRY, builtAt: '2026-06-02T00:00:00.000Z' });

    expect(reportArtifactTransfer).toHaveBeenCalledWith(expect.objectContaining({ backgroundedDuringTransfer: false }));
  });

  it('omits firstByteMs when no progress callback ever fired', async () => {
    await mobileSnapshotSource.downloadArtifact(ENTRY);

    const report = reportArtifactTransfer.mock.calls[0][0] as Record<string, unknown>;
    expect('firstByteMs' in report).toBe(false);
  });

  it('reports a cancelled transfer as aborted, not failed', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY, { signal: controller.signal })).rejects.toThrow();

    expect(reportArtifactTransfer).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'aborted' }));
  });

  it('reports a failed transfer as failed', async () => {
    state.downloadError = new Error('boom');

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow();

    expect(reportArtifactTransfer).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
  });

  it('reports sizeMismatch on a short body', async () => {
    state.downloadedFileSize = 10;

    await expect(mobileSnapshotSource.downloadArtifact({ ...ENTRY, uncompressedBytes: 3_000_000 })).rejects.toThrow();

    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'failed', sizeMismatch: true, bytesOnDisk: 10 }),
    );
  });

  it('emits NOTHING for a reused artifact — the denominator stays real network work', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(reportArtifactTransfer).not.toHaveBeenCalled();
  });

  it('emits NOTHING when the disk-space precheck refuses before any bytes move', async () => {
    state.availableDiskSpace = 1;

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(/insufficient disk space/);

    expect(reportArtifactTransfer).not.toHaveBeenCalled();
  });

  it('reports a shape-1 grades transfer without the dimensions its manifest block does not carry', async () => {
    await mobileSnapshotSource.downloadGradesArtifact?.({
      key: 'board-snapshots/v1-gzip/kilter/8/2026-06-01-grades.db',
      url: 'https://example.test/artifacts/kilter-8-grades.db',
      bytes: 2_000_000,
      contentEncoding: 'gzip',
      builtAt: '2026-06-01T00:00:00.000Z',
      schemaVersion: 1,
      tables: {
        board_climb_grades: { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 900 },
      },
    });

    const report = reportArtifactTransfer.mock.calls[0][0] as Record<string, unknown>;
    expect(report).toMatchObject({ artifact: 'grades', outcome: 'completed', wireBytes: 2_000_000 });
    expect('boardType' in report).toBe(false);
    expect('layoutId' in report).toBe(false);
    expect('expectedDecodedBytes' in report).toBe(false);
  });
});

describe('deleteArtifact', () => {
  it('deletes the file AND its completeness sidecar at the given plain path, best-effort', async () => {
    seedRetainedArtifact('file:///cache/board-snapshots/kilter-8.db', ENTRY.builtAt);

    await mobileSnapshotSource.deleteArtifact('/cache/board-snapshots/kilter-8.db');

    expect(new Set(state.deletedUris)).toEqual(
      new Set(['file:///cache/board-snapshots/kilter-8.db', 'file:///cache/board-snapshots/kilter-8.db.complete']),
    );
  });

  it('is a no-op when the file is already gone', async () => {
    await mobileSnapshotSource.deleteArtifact('/cache/board-snapshots/kilter-8.db');
    expect(state.deletedUris).toEqual([]);
  });
});

// Artifact retention (issue #4310). Before this, `runBootstrapPhase` deleted
// every downloaded artifact in a `finally`, so locking the phone mid-cycle threw
// away a 103 MB Kilter download and started it again on the next wake.
describe('retention and reuse', () => {
  it('writes a completeness sidecar naming the artifact build only after the gzip sniff passes', async () => {
    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.get(SIDECAR_URI)?.text).toBe(ENTRY.builtAt);
  });

  it('does NOT write a sidecar when the body arrived still gzip-compressed', async () => {
    state.downloadBytes = GZIP_BYTES;

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY)).rejects.toThrow(SnapshotPermanentMissError);

    expect(state.files.has(SIDECAR_URI)).toBe(false);
  });

  it('reuses a retained artifact for the same build with no network call at all', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);

    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.downloadCalls).toHaveLength(0);
    expect(result?.reused).toBe(true);
    expect(result?.filePath).toBe(ARTIFACT_URI.replace('file://', ''));
  });

  it('re-downloads a retained file that has NO sidecar — a half-written body is never reused', async () => {
    state.files.set(ARTIFACT_URI, { bytes: PLAIN_SQLITE_BYTES, text: null, size: 12, lastModified: 1 });

    const result = await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.downloadCalls).toHaveLength(1);
    expect(result?.reused).toBeUndefined();
  });

  it('re-downloads when the sidecar names a DIFFERENT build than the manifest asks for', async () => {
    seedRetainedArtifact(ARTIFACT_URI, '2026-05-01T00:00:00.000Z');

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.downloadCalls).toHaveLength(1);
  });

  it('sweeps a superseded build of the same board+layout once the new one lands', async () => {
    const supersededUri = 'file://cache-root/board-snapshots/kilter-8-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(supersededUri, '2026-05-01T00:00:00.000Z');

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(supersededUri)).toBe(false);
    expect(state.files.has(ARTIFACT_URI)).toBe(true);
  });

  it('keeps a DIFFERENT layout’s retained artifact — retention is per (board, layout)', async () => {
    const otherLayoutUri = 'file://cache-root/board-snapshots/tension-9-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(otherLayoutUri, '2026-05-01T00:00:00.000Z');

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(otherLayoutUri)).toBe(true);
  });

  it('evicts oldest-first once retained artifacts exceed the byte budget', async () => {
    const oldest = 'file://cache-root/board-snapshots/tension-9-2026-01-01T00-00-00-000Z.db';
    const newer = 'file://cache-root/board-snapshots/moonboard-2-2026-04-01T00-00-00-000Z.db';
    seedRetainedArtifact(oldest, '2026-01-01T00:00:00.000Z', 300 * 1024 * 1024);
    seedRetainedArtifact(newer, '2026-04-01T00:00:00.000Z', 300 * 1024 * 1024);
    state.files.get(oldest)!.lastModified = 1;
    state.files.get(newer)!.lastModified = 2;

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(oldest)).toBe(false);
    expect(state.files.has(newer)).toBe(true);
  });

  it('counts the artifact it just downloaded against the budget', async () => {
    // A survivor that exactly fills the 400 MB budget leaves no room for the
    // file this cycle downloaded — which is retained too whenever the cycle is
    // cut short before the import. Excluding it would let the directory settle
    // at budget-plus-one-artifact.
    const filling = 'file://cache-root/board-snapshots/tension-9-2026-01-01T00-00-00-000Z.db';
    seedRetainedArtifact(filling, '2026-01-01T00:00:00.000Z', 400 * 1024 * 1024);

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(filling)).toBe(false);
    expect(state.files.has(ARTIFACT_URI)).toBe(true);
  });

  it('retains nothing but the fresh artifact when free space is under the floor', async () => {
    const otherLayoutUri = 'file://cache-root/board-snapshots/tension-9-2026-05-01T00-00-00-000Z.db';
    seedRetainedArtifact(otherLayoutUri, '2026-05-01T00:00:00.000Z');
    // Above the 6x download requirement for a 1 MB entry, below the 1.5 GB
    // retention floor.
    state.availableDiskSpace = 900 * 1024 * 1024;

    await mobileSnapshotSource.downloadArtifact(ENTRY);

    expect(state.files.has(otherLayoutUri)).toBe(false);
    expect(state.files.has(ARTIFACT_URI)).toBe(true);
  });

  it('passes the caller’s AbortSignal through so a torn-down cycle cancels the transfer', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(mobileSnapshotSource.downloadArtifact(ENTRY, { signal: controller.signal })).rejects.toThrow(
      /transfer failed/,
    );
    expect(state.downloadCalls[0].hasSignal).toBe(true);
  });

  it('releaseArtifact deletes an IMPORTED artifact — its rows are in the database now', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);

    await mobileSnapshotSource.releaseArtifact?.(ARTIFACT_URI.replace('file://', ''), { imported: true });

    expect(state.files.has(ARTIFACT_URI)).toBe(false);
    expect(state.files.has(SIDECAR_URI)).toBe(false);
  });

  it('releaseArtifact KEEPS an unimported artifact so the next cycle reuses it', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);

    await mobileSnapshotSource.releaseArtifact?.(ARTIFACT_URI.replace('file://', ''), { imported: false });

    expect(state.files.has(ARTIFACT_URI)).toBe(true);
    expect(state.files.has(SIDECAR_URI)).toBe(true);
  });
});

// The layout's separate Boardsesh-grades artifact (issue #4310). Small next to
// the ~100 MB climbs file, but it removes hundreds of serial authenticated
// GraphQL pages from every Kilter and Tension download.
describe('downloadGradesArtifact', () => {
  const GRADES_ARTIFACT = {
    key: 'board-snapshots/v1-gzip/kilter/8/2026-06-01T00-00-00-000Z-grades.db',
    url: 'https://example.test/artifacts/kilter-8-grades.db',
    bytes: 2_000_000,
    contentEncoding: 'gzip' as const,
    builtAt: '2026-06-01T00:00:00.000Z',
    schemaVersion: 1,
    tables: {
      board_climb_grades: { watermarkUpdatedAt: '2026-05-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 900 },
    },
  };

  it('downloads to a key-derived filename and returns a plain filesystem path', async () => {
    const result = await mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT);

    expect(state.downloadCalls).toEqual([
      { url: GRADES_ARTIFACT.url, idempotent: true, hasOnProgress: false, hasSignal: false },
    ]);
    expect(result?.filePath.startsWith('file://')).toBe(false);
    // Key-derived: the manifest's grades block carries no board/layout pair,
    // and the key is already content-addressed by build stamp.
    expect(result?.filePath).toContain('board-snapshots-v1-gzip-kilter-8');
    // No completeness sidecar: a grades file is never retained across cycles
    // (the engine deletes it in its finally), so nothing may mark it reusable.
    expect([...state.files.keys()].some((uri) => uri.endsWith('.complete'))).toBe(false);
  });

  it('applies the same free-space guard as the whole-layout artifact', async () => {
    state.availableDiskSpace = GRADES_ARTIFACT.bytes * 2; // under the 6x gzip multiple

    await expect(mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT)).rejects.toThrow(
      /insufficient disk space/,
    );
    expect(state.downloadCalls).toHaveLength(0);
  });

  const gradesUri =
    'file://cache-root/board-snapshots/board-snapshots-v1-gzip-kilter-8-2026-06-01T00-00-00-000Z-grades-db.db';

  it('clears a partial grades file before its space check without evicting the layout', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);
    state.files.set(gradesUri, { bytes: PLAIN_SQLITE_BYTES, text: null, size: 1_000_000, lastModified: 1 });
    state.availableDiskSpace = GRADES_ARTIFACT.bytes * 6 - 1_000_000;

    await expect(mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT)).resolves.toBeDefined();

    expect(state.deletedUris).toEqual([gradesUri]);
    expect(state.files.has(`${gradesUri}.complete`)).toBe(false);
    expect(state.downloadCalls).toHaveLength(1);
  });

  it('reclaims an interrupted grades prefetch before checking combined space for a retained layout', async () => {
    const layoutBytes = 3_000_000;
    const entry = { ...ENTRY, uncompressedBytes: layoutBytes, grades: GRADES_ARTIFACT };
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt, layoutBytes);
    state.files.set(gradesUri, { bytes: PLAIN_SQLITE_BYTES, text: null, size: 1_000_000, lastModified: 1 });
    state.availableDiskSpace = layoutBytes + GRADES_ARTIFACT.bytes * 6 + 32 * 1024 * 1024 - 1_000_000;

    await expect(mobileSnapshotSource.downloadArtifact(entry)).resolves.toMatchObject({ reused: true });

    expect(state.deletedUris).toEqual([gradesUri]);
    expect(state.downloadCalls).toEqual([]);
  });

  it('protects this cycle’s grades across sizes and layouts, including the low-space sweep', async () => {
    const otherKey = GRADES_ARTIFACT.key.replace('kilter/8', 'kilter/9');
    const otherUri = gradesUri.replace('kilter-8', 'kilter-9');
    for (const uri of [gradesUri, otherUri]) {
      state.files.set(uri, { bytes: PLAIN_SQLITE_BYTES, text: null, size: 1_000_000, lastModified: 1 });
    }
    state.availableDiskSpace = (ENTRY.bytes + GRADES_ARTIFACT.bytes) * 6;

    await mobileSnapshotSource.downloadArtifact(
      { ...ENTRY, grades: GRADES_ARTIFACT },
      { gradesKeysInUse: [GRADES_ARTIFACT.key, otherKey] },
    );

    expect(state.deletedUris).toEqual([]);
    expect(state.downloadCalls).toHaveLength(1);
  });

  it('never clears the retained layout when a malformed grades key maps to the same filename', async () => {
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt);
    const grades = { ...GRADES_ARTIFACT, key: 'kilter-8-2026-06-01T00-00-00-000Z' };

    await expect(mobileSnapshotSource.downloadArtifact({ ...ENTRY, grades })).resolves.toMatchObject({ reused: true });
    await mobileSnapshotSource.downloadGradesArtifact?.(grades);

    expect(state.deletedUris).toEqual([]);
  });

  it.each([
    { grades: { ...GRADES_ARTIFACT, uncompressedBytes: 5_000_000 }, gradesBytes: GRADES_ARTIFACT.bytes + 5_000_000 },
    { grades: GRADES_ARTIFACT, gradesBytes: GRADES_ARTIFACT.bytes * 6 },
  ])('reserves $gradesBytes bytes for pending grades beside a retained layout', async ({ grades, gradesBytes }) => {
    const layoutBytes = 3_000_000;
    const entry = { ...ENTRY, uncompressedBytes: layoutBytes, grades };
    seedRetainedArtifact(ARTIFACT_URI, ENTRY.builtAt, layoutBytes);
    state.availableDiskSpace = layoutBytes + gradesBytes + 32 * 1024 * 1024 - 1;

    await expect(mobileSnapshotSource.downloadArtifact(entry)).rejects.toThrow(/insufficient disk space/);
    state.availableDiskSpace += 1;
    await expect(mobileSnapshotSource.downloadArtifact(entry)).resolves.toMatchObject({ reused: true });
    expect(state.downloadCalls).toEqual([]);
    expect(state.deletedUris).toEqual([]);
  });

  it('normalizes localized background decode errors through the same grades transfer boundary', async () => {
    const nativeCause = new Error('Unable to download a file: 无法解码原始数据');
    state.downloadError = nativeCause;
    const rejection = await mobileSnapshotSource
      .downloadGradesArtifact?.(GRADES_ARTIFACT)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(SnapshotBackgroundTransferInterruptedError);
    expect((rejection as Error).cause).toBe(nativeCause);
    expect(classifySnapshotTransferFailure(rejection)?.expected).toBe(true);
  });

  it('forwards grades cancellation and byte progress to the downloader', async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();
    state.downloadProgressFrames = [{ bytesWritten: 100, totalBytes: 200 }];
    await mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT, {
      signal: controller.signal,
      onProgress,
    });
    expect(state.downloadCalls[0]).toMatchObject({ hasSignal: true, hasOnProgress: true });
    expect(onProgress).toHaveBeenCalledWith({ bytesWritten: 100, totalBytes: 200 });
  });

  it('cancels the grades transfer through the forwarded abort signal', async () => {
    const controller = new AbortController();
    state.downloadProgressFrames = [{ bytesWritten: 100, totalBytes: 200 }];

    await expect(
      mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT, {
        signal: controller.signal,
        onProgress: () => controller.abort(),
      }),
    ).rejects.toThrow(/download cancelled/);

    expect(state.files.size).toBe(0);
    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ artifact: 'grades', outcome: 'aborted' }),
    );
  });

  it('finishes a valid grades transfer when its progress callback throws', async () => {
    state.downloadProgressFrames = [{ bytesWritten: 100, totalBytes: -1 }];
    const onProgress = vi.fn(() => {
      throw new Error('progress sink failed');
    });

    await expect(
      mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT, { onProgress }),
    ).resolves.not.toBeNull();

    expect(onProgress).toHaveBeenCalledWith({ bytesWritten: 100, totalBytes: null });
    expect(reportArtifactTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ artifact: 'grades', outcome: 'completed' }),
    );
  });

  describe.each([
    {
      label: 'both decoded sizes share one reserve',
      entry: {
        ...ENTRY,
        uncompressedBytes: 3_000_000,
        grades: { ...GRADES_ARTIFACT, uncompressedBytes: 5_000_000 },
      },
      requiredBytes: ENTRY.bytes + 3_000_000 + GRADES_ARTIFACT.bytes + 5_000_000 + 32 * 1024 * 1024,
    },
    {
      label: 'legacy gzip artifacts keep both conservative estimates',
      entry: { ...ENTRY, grades: GRADES_ARTIFACT },
      requiredBytes: ENTRY.bytes * 6 + GRADES_ARTIFACT.bytes * 6,
    },
    {
      label: 'legacy identity artifacts keep both conservative estimates',
      entry: {
        ...ENTRY,
        contentEncoding: 'identity' as const,
        grades: { ...GRADES_ARTIFACT, contentEncoding: 'identity' as const },
      },
      requiredBytes: ENTRY.bytes * 2 + GRADES_ARTIFACT.bytes * 2,
    },
    {
      label: 'legacy grades keep their estimate beside an exact layout',
      entry: { ...ENTRY, uncompressedBytes: 3_000_000, grades: GRADES_ARTIFACT },
      requiredBytes: ENTRY.bytes + 3_000_000 + GRADES_ARTIFACT.bytes * 6 + 32 * 1024 * 1024,
    },
    {
      label: 'a legacy layout keeps its estimate beside exact grades',
      entry: { ...ENTRY, grades: { ...GRADES_ARTIFACT, uncompressedBytes: 5_000_000 } },
      requiredBytes: ENTRY.bytes * 6 + GRADES_ARTIFACT.bytes + 5_000_000 + 32 * 1024 * 1024,
    },
  ])('combined space reservation: $label', ({ entry, requiredBytes }) => {
    it.each([-1, 0, 1])('checks the combined requirement at offset %i bytes', async (offset) => {
      state.availableDiskSpace = requiredBytes + offset;
      state.downloadedFileSize = entry.uncompressedBytes ?? (entry.contentEncoding === 'identity' ? entry.bytes : null);

      if (offset < 0) {
        await expect(mobileSnapshotSource.downloadArtifact(entry)).rejects.toThrow(/insufficient disk space/);
        expect(state.downloadCalls).toHaveLength(0);
      } else {
        await expect(mobileSnapshotSource.downloadArtifact(entry)).resolves.not.toBeNull();
        expect(state.downloadCalls).toHaveLength(1);
      }
    });
  });

  it('permanently misses (and deletes) a body that arrived still gzip-compressed', async () => {
    state.downloadBytes = GZIP_BYTES;

    await expect(mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT)).rejects.toThrow(
      SnapshotPermanentMissError,
    );
    expect(state.deletedUris).toHaveLength(1);
  });

  it('keeps the underlying download exception as `cause` for the transport classifier', async () => {
    const downloadError = Object.assign(new Error('The request timed out.'), {
      name: 'UnableToDownloadException',
    });
    state.downloadError = downloadError;

    const rejection = await mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT).catch((error) => error);

    expect((rejection as Error).cause).toBe(downloadError);
  });

  // The exact decoded-size gate on the GRADES file. A grades block published in
  // artifact shape 2 carries `uncompressedBytes` (docs/data/board-snapshots.md,
  // "Artifact shape"); one published in shape 1 does not. The gate is the layout
  // artifact's, reached through the same `expectedDecodedBytesFor`, so the app
  // starts holding grades downloads to their exact size the moment the export
  // publishes shape 2, with no app change in between.
  describe('the exact decoded-size gate', () => {
    const DECODED_BYTES = 5_000_000;
    const SHAPE_2_GRADES = { ...GRADES_ARTIFACT, uncompressedBytes: DECODED_BYTES };

    it.each([-1, 0, 1])('checks standalone grades plus one reserve at offset %i bytes', async (offset) => {
      state.availableDiskSpace = GRADES_ARTIFACT.bytes + DECODED_BYTES + 32 * 1024 * 1024 + offset;
      state.downloadedFileSize = DECODED_BYTES;

      if (offset < 0) {
        await expect(mobileSnapshotSource.downloadGradesArtifact?.(SHAPE_2_GRADES)).rejects.toThrow(
          /insufficient disk space/,
        );
        expect(state.downloadCalls).toHaveLength(0);
      } else {
        await expect(mobileSnapshotSource.downloadGradesArtifact?.(SHAPE_2_GRADES)).resolves.not.toBeNull();
        expect(state.downloadCalls).toHaveLength(1);
      }
    });

    it('accepts a grades file whose size is exactly the block’s uncompressedBytes', async () => {
      state.downloadedFileSize = DECODED_BYTES;

      const result = await mobileSnapshotSource.downloadGradesArtifact?.(SHAPE_2_GRADES);

      expect(result?.filePath).toContain('board-snapshots-v1-gzip-kilter-8');
      expect(state.deletedUris).toHaveLength(0);
      expect(reportHandledError).not.toHaveBeenCalled();
      expect(reportArtifactTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          artifact: 'grades',
          outcome: 'completed',
          expectedDecodedBytes: DECODED_BYTES,
          bytesOnDisk: DECODED_BYTES,
          sizeMismatch: false,
        }),
      );
    });

    it('rejects a grades file of any other size, and reports it the way the layout gate does', async () => {
      state.downloadedFileSize = DECODED_BYTES - 1;

      const rejection = await mobileSnapshotSource
        .downloadGradesArtifact?.(SHAPE_2_GRADES)
        .catch((error: unknown) => error);

      // The same typed error, so the engine files it under the same reason.
      expect(rejection).toBeInstanceOf(SnapshotArtifactTruncatedError);
      expect((rejection as Error).message).toMatch(/expected 5000000 bytes, got 4999999/);
      // Deleted before anything could ATTACH it.
      expect(state.deletedUris).toHaveLength(1);
      expect([...state.files.keys()].some((uri) => uri.includes('grades'))).toBe(false);
      expect(reportHandledError).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'snapshot artifact size mismatch' }),
        expect.objectContaining({
          tags: { source: 'offline-sync', kind: 'snapshot-bootstrap' },
          extra: expect.objectContaining({
            gradesKey: GRADES_ARTIFACT.key,
            expectedDecodedBytes: DECODED_BYTES,
            bytesOnDisk: DECODED_BYTES - 1,
          }),
        }),
      );
      expect(reportArtifactTransfer).toHaveBeenCalledWith(
        expect.objectContaining({
          artifact: 'grades',
          outcome: 'failed',
          sizeMismatch: true,
          bytesOnDisk: DECODED_BYTES - 1,
        }),
      );
    });

    it('rejects a grades file LONGER than expected too: the check is equality, not a floor', async () => {
      state.downloadedFileSize = DECODED_BYTES + 4096;

      await expect(mobileSnapshotSource.downloadGradesArtifact?.(SHAPE_2_GRADES)).rejects.toBeInstanceOf(
        SnapshotArtifactTruncatedError,
      );
    });

    it('does not gate a shape-1 gzip grades block, which carries no uncompressedBytes', async () => {
      expect('uncompressedBytes' in GRADES_ARTIFACT).toBe(false);
      state.downloadedFileSize = 123;

      await expect(mobileSnapshotSource.downloadGradesArtifact?.(GRADES_ARTIFACT)).resolves.toEqual(
        expect.objectContaining({ filePath: expect.stringContaining('board-snapshots-v1-gzip-kilter-8') }),
      );
      expect(reportHandledError).not.toHaveBeenCalled();
      const report = reportArtifactTransfer.mock.calls[0][0] as Record<string, unknown>;
      expect('expectedDecodedBytes' in report).toBe(false);
      expect('sizeMismatch' in report).toBe(false);
    });

    it('keeps the gzip sniff winning over the size gate for a still-compressed grades body', async () => {
      state.downloadBytes = GZIP_BYTES;
      state.downloadedFileSize = DECODED_BYTES - 1;

      await expect(mobileSnapshotSource.downloadGradesArtifact?.(SHAPE_2_GRADES)).rejects.toBeInstanceOf(
        SnapshotPermanentMissError,
      );
    });
  });
});
