import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { state, reachability } from './snapshot-source-file-system';
import { Directory, File } from 'expo-file-system';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { setBackgrounded, type SnapshotManifestEntry } from '@boardsesh/offline-sync';

const track = vi.hoisted(() => vi.fn());
vi.mock('../../lib/analytics', () => ({ track }));
vi.mock('../../lib/env', () => ({ SNAPSHOT_BASE_URL: 'https://example.test' }));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../lib/offline-engine', () => ({ isOfflineEngineEnabled: () => true }));
vi.mock('../offline-sync-adapter', () => ({ getLastKnownMetered: () => null }));
vi.mock('../download-request-telemetry', () => ({ downloadTransferProperties: () => ({}) }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

import { mobileSnapshotSource } from '../snapshot-source';
import { clearRetainedDownloadTasks, isDownloadTaskRetained } from '../download-task-retention';

const entry: SnapshotManifestEntry = {
  boardType: 'kilter',
  layoutId: 1,
  key: 'kilter/1/artifact.db',
  url: 'https://example.test/kilter/1/artifact.db',
  bytes: 1_000_000,
  uncompressedBytes: 3_000_000,
  contentEncoding: 'gzip',
  builtAt: '2026-12-01T00:00:00.000Z',
  schemaVersion: 1,
  tables: {
    board_climbs: { watermarkUpdatedAt: '2026-12-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 100 },
    board_climb_stats: { watermarkUpdatedAt: '2026-12-01T00:00:00Z', watermarkSyncSeq: '10', rowCount: 100 },
  },
};

let elapsedMs: number;
beforeEach(() => {
  elapsedMs = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => 1_800_000_000_000 + elapsedMs);
  vi.spyOn(performance, 'now').mockImplementation(() => elapsedMs);
  track.mockClear();
  reachability.isRetainedByApp = isDownloadTaskRetained;
  state.files.clear();
  state.downloadError = null;
  state.downloadedFileSize = entry.uncompressedBytes ?? null;
  state.downloadProgressFrames = [
    { bytesWritten: 0, totalBytes: -1 },
    { bytesWritten: 100, totalBytes: -1 },
    { bytesWritten: 2_000_000, totalBytes: -1 },
  ];
  vi.spyOn(Directory.prototype, 'create').mockImplementation(() => {
    elapsedMs += 2_000;
  });
  vi.spyOn(File.prototype, 'readableStream').mockImplementation(() => {
    elapsedMs += 1_000;
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x53, 0x51, 0x4c, 0x69]));
        controller.close();
      },
    });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  clearRetainedDownloadTasks();
  setBackgrounded(false);
});

function onProgress({ bytesWritten }: { bytesWritten: number }): void {
  elapsedMs += bytesWritten === 0 ? 100 : 450;
}

function transferProperties() {
  expect(track).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.OfflineArtifactTransfer, expect.any(Object));
  return track.mock.calls[0][1] as Record<string, unknown>;
}

describe('snapshot task timing', () => {
  it('excludes local preparation and verification while keeping the original wall-time series', async () => {
    await mobileSnapshotSource.downloadArtifact(entry, { onProgress });
    expect(transferProperties()).toMatchObject({
      outcome: 'completed',
      wallMs: 4_000,
      firstByteMs: 2_100,
      wireKbps: 2_000,
      taskMs: 1_000,
      taskFirstProgressMs: 100,
      taskKbps: 8_000,
    });
  });

  it('omits estimated speed when JS observed a suspension during the transfer', async () => {
    await mobileSnapshotSource.downloadArtifact(entry, {
      onProgress: (progress) => {
        onProgress(progress);
        setBackgrounded(true);
      },
    });
    const properties = transferProperties();
    expect(properties).toMatchObject({ taskMs: 1_000, backgroundedDuringTransfer: true });
    expect(properties).not.toHaveProperty('taskKbps');
  });

  it('preserves elapsed time on a failed transfer without crediting the whole object', async () => {
    state.downloadError = new Error('connection lost');
    await expect(mobileSnapshotSource.downloadArtifact(entry, { onProgress })).rejects.toThrow('connection lost');
    const properties = transferProperties();
    expect(properties).toMatchObject({ outcome: 'failed', taskMs: 1_000, taskFirstProgressMs: 100 });
    expect(properties).not.toHaveProperty('taskKbps');
  });

  it('keeps a zero-duration task distinct from an unobserved progress frame', async () => {
    await mobileSnapshotSource.downloadArtifact(entry);
    const properties = transferProperties();
    expect(properties).toMatchObject({ taskMs: 0 });
    expect(properties).not.toHaveProperty('taskFirstProgressMs');
    expect(properties).not.toHaveProperty('taskKbps');
  });
});
