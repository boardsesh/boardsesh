// Mobile SnapshotSource: the platform I/O the offline-sync engine's snapshot
// bootstrap phase (@boardsesh/offline-sync's snapshot-bootstrap.ts, "Phase 3")
// injects to warm a freshly-enabled board scope from a pre-built artifact
// instead of paging the whole catalog over GraphQL. See
// packages/backend/src/scripts/export-board-snapshots.ts for what this
// downloads: a per-(boardType, layoutId) SQLite file uploaded to R2
// under `board-snapshots/v1-gzip/` (the prefix the shipped builds point at),
// plus `manifest.json` listing every artifact's URL, stored size, content
// encoding, and resume watermarks. Live artifacts are gzip-encoded and this
// adapter verifies the body was decoded before handing the file to SQLite; the
// identity prefix (`board-snapshots/v1/`) is still published as a rollback
// target, so the identity path below stays load-bearing.
//
// The engine only consumes what this returns — it never fetches, downloads, or
// gunzips anything itself (see snapshot-bootstrap.ts's `SnapshotSource`
// contract). EVERY failure path here (disk space, directory creation, download
// error, an unreadable body, a stubborn gzip body) THROWS a descriptive Error
// carrying the underlying exception as its `cause`, and the engine reports that
// chain — see `runBootstrapPhase`'s `cachedDownload` handling in pull-client.ts.
// A transport-shaped cause is reported as a warning rather than an error; every
// failure the engine sees from `downloadArtifact` still uses its appropriate
// bounded retry budget before falling back to the ordinary paged crawl
// (issue #4106: these used to `return null` on real
// failures, which is a legal contract but reported `cause: null` for
// everything; issue #4238: the causes that survived were only interpolated into
// the message, so the classifier could not see them and every offline user's
// failure landed as a Sentry `error`).

import { Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import {
  isBackgrounded,
  onTeardown,
  SnapshotArtifactTruncatedError,
  SnapshotBackgroundTransferInterruptedError,
  SnapshotPostTransferError,
  SnapshotTransferError,
  SnapshotPermanentMissError,
  type SnapshotArtifactHandle,
  type SnapshotDownloadOptions,
  type SnapshotGradesArtifact,
  type SnapshotManifestEntry,
  type SnapshotSource,
  parseSnapshotManifest,
  classifySnapshotTransferFailure,
  isSnapshotBackgroundDecodeError,
} from '@boardsesh/offline-sync';
import { SNAPSHOT_BASE_URL } from '../lib/env';
import { expectedDecodedBytesFor } from './snapshot-artifact-size';
import { holdSnapshot, unholdSnapshot } from './snapshot-paths';
import {
  deleteArtifact,
  prepareSnapshotStorage,
  releaseArtifact,
  safeDeleteFile,
  type SnapshotStorageRequest,
} from './snapshot-storage';
import { reportHandledError } from '../lib/error-reporting';
import { resolveSnapshotDownloadStrategy, type SnapshotDownloadStrategy } from './download-strategy';
import { releaseDownloadTaskAfterNativeCompletion, retainDownloadTask } from './download-task-retention';
import {
  reportArtifactTransfer,
  type ArtifactTransferOutcome,
  type ArtifactTransferReport,
} from './artifact-transfer-telemetry';

type TransferTiming = Pick<ArtifactTransferReport, 'firstByteMs' | 'taskFirstProgressMs' | 'taskMs'>;

// Fixed per platform for the lifetime of the bundle: iOS uses a background
// URLSession so locking the phone does not kill a 100 MB transfer; Android uses
// the DownloadTask foreground arm (its native implementation ignores session
// type, but uses the task-specific OkHttp client).
const activeStrategy: SnapshotDownloadStrategy = resolveSnapshotDownloadStrategy(Platform.OS);

const MANIFEST_URL = `${SNAPSHOT_BASE_URL}/manifest.json`;
export const SNAPSHOT_MANIFEST_FETCH_TIMEOUT_MS = 15_000;

// The directory name lives in `snapshot-paths.ts` — an import-free module — so
// the cache sweeper can reap artifacts from the same directory this writes to
// without dragging `react-native` (imported above for `Platform.OS`) into its
// module graph. Re-exported here because this is where callers expect to find
// it, and re-literalling the name would silently sweep nothing if it ever moved.
export { SNAPSHOT_DIR_NAME } from './snapshot-paths';

const GZIP_MAGIC_BYTE_0 = 0x1f;
const GZIP_MAGIC_BYTE_1 = 0x8b;

/**
 * A plain filesystem path (no `file://` scheme) for the SQLite ATTACH
 * statement in snapshot-bootstrap.ts. SQLite's ATTACH filename resolution only
 * reliably accepts a bare path unless the connection was explicitly opened in
 * URI mode — expo-sqlite does not guarantee that, so stripping the scheme here
 * (rather than trusting `file://` to work) is the portable choice across both
 * platforms' bundled sqlite3.
 */
function toSqlitePath(fileUri: string): string {
  return fileUri.startsWith('file://') ? fileUri.slice('file://'.length) : fileUri;
}

/**
 * True when `file`'s first two bytes are the gzip magic number — i.e. the
 * native HTTP stack did NOT transparently decompress a `Content-Encoding:
 * gzip` response body, and the file on disk is still the raw gzip stream.
 * A ReadableStream may legally yield empty (or 1-byte) chunks before real
 * data, so this keeps reading until it has the two header bytes or EOF — but
 * never more than that, so it stays cheap even for a large artifact.
 */
async function looksGzipCompressed(file: File): Promise<boolean> {
  const reader = file.readableStream().getReader();
  try {
    const header: number[] = [];
    while (header.length < 2) {
      const { value, done } = await reader.read();
      if (done) {
        return false;
      } // < 2 bytes total — not a gzip stream
      for (const byte of value ?? []) {
        header.push(byte);
        if (header.length === 2) {
          break;
        }
      }
    }
    return header[0] === GZIP_MAGIC_BYTE_0 && header[1] === GZIP_MAGIC_BYTE_1;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/**
 * The task strategy passes `sessionType` explicitly on both platforms so the
 * telemetry label and native behaviour cannot drift.
 */
async function runTransfer(args: {
  strategy: SnapshotDownloadStrategy;
  url: string;
  destination: File;
  onProgress?: SnapshotDownloadOptions['onProgress'];
  signal?: AbortSignal;
  startedAt: number;
  timing: TransferTiming;
}): Promise<File> {
  const onProgress = ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) => {
    if (args.timing.firstByteMs === undefined && bytesWritten > 0) {
      args.timing.firstByteMs = Date.now() - args.startedAt;
      args.timing.taskFirstProgressMs = Math.round(performance.now() - taskStartedAt);
    }
    try {
      // Android reports -1 for gzip bodies. The engine expects null for unknown totals.
      args.onProgress?.({ bytesWritten, totalBytes: totalBytes > 0 ? totalBytes : null });
    } catch {
      // A broken progress sink must not fail a valid transfer.
    }
  };
  const task = File.createDownloadTask(args.url, args.destination, {
    sessionType: args.strategy === 'task-background' ? 'background' : 'foreground',
    ...(args.signal ? { signal: args.signal } : {}),
    ...(args.onProgress ? { onProgress } : {}),
  });
  // Keep the handle pinned across settlement (#5297). Expo 57.0.6 could
  // resolve a download before the URLSession delegate cleared its task
  // pointer. Immediate release or GC could then cancel a task during native
  // teardown and crash the process. See download-task-retention.ts.
  //
  // Expo 58.0.18 finishes the task before settling the promise in
  // didCompleteWithError. Its iOS delegate has already moved the file by
  // then, so the JS timing below includes that move. Keep the same retention
  // window for older native runtimes and cancellation owned by args.signal.
  retainDownloadTask(task);
  const taskStartedAt = performance.now();
  try {
    const file = await task.downloadAsync();
    // `downloadAsync` resolves null ONLY when `pause()` was called, which we
    // never do. Treat it as a failed transfer rather than a silent success that
    // would hand the engine a handle to a file nobody wrote.
    if (!file) {
      throw new Error('snapshot download: transfer ended without a file');
    }
    return file;
  } finally {
    args.timing.taskMs = Math.round(performance.now() - taskStartedAt);
    // Start the retention countdown on both success and failure.
    releaseDownloadTaskAfterNativeCompletion(task);
  }
}

/**
 * Fetch the manifest JSON. Returns `null` only when the manifest is genuinely
 * absent. HTTP outages and malformed responses throw so the engine retries the
 * manifest path instead of silently falling back to the paged crawl.
 */
async function fetchManifest(): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SNAPSHOT_MANIFEST_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(MANIFEST_URL, { cache: 'no-store', signal: controller.signal });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`snapshot manifest fetch failed with HTTP ${response.status}`);
    }
    const manifest = parseSnapshotManifest(await response.json());
    if (!manifest) {
      return null;
    }
    // Never install a pre-privacy artifact, including a cached file with an
    // unchanged URL. Missing safe artifacts use authenticated paged sync.
    return {
      ...manifest,
      entries: manifest.entries
        .filter((entry) => entry.privacyVersion === 1)
        .map((entry) => ({
          ...entry,
          grades: entry.grades?.privacyVersion === 1 ? entry.grades : undefined,
        })),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/** Same idiom as `formatError` in offline-sync's mutation-queue/drainer.ts. */
function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The disk-space, directory-creation, and actual-download failure branches
 * below used to `return null` on a real error, which is a legal SnapshotSource
 * contract (see the doc comment on downloadArtifact in snapshot-bootstrap.ts —
 * "return null or throw, both count as an attempt"), but it meant
 * `runBootstrapPhase`'s `cachedDownload.cause` (only ever set inside a
 * `catch`) stayed `null` for every one of these — so Sentry's
 * `reportSnapshotBootstrapError` reported `cause: null` for every real-world
 * download failure, with no way to tell a 404 from a timeout from a disk-full
 * device without reproducing it (issue #4106).
 *
 * Each wrapper keeps the underlying exception as its `cause` as well as in its
 * message. The message alone reads fine in Sentry's title but is invisible to
 * the shared transport classifier, which walks `.cause` — and that classifier is
 * what decides whether expo-file-system's `UnableToDownloadException("The
 * request timed out.")` is an offline user (a warning) or a real fault (an
 * error). Issue #4238.
 */
/** Everything `downloadSnapshotFile` needs that differs between the two artifact kinds. */
type SnapshotArtifactRequest = SnapshotStorageRequest & {
  label: string;
  telemetryExtra: Record<string, unknown>;
  boardType?: string;
  layoutId?: number;
};

/**
 * The shared download body for BOTH artifact kinds: superseded-partial sweep,
 * free-space check, content-addressed destination, transfer, the gzip magic-byte
 * sniff, and the exact decoded-size gate. The only differences between the
 * whole-layout artifact and the separate grades artifact are the filename, the
 * label in error messages, and retention — which only the whole-layout file gets.
 */
async function downloadSnapshotFile(
  artifact: SnapshotArtifactRequest,
  options?: SnapshotDownloadOptions,
): Promise<SnapshotArtifactHandle | null> {
  const expectedDecodedBytes = expectedDecodedBytesFor(artifact.entry);
  // Latched for this transfer, so a flag resolving mid-download cannot mislabel
  // the measurement it produces.
  const strategy = activeStrategy;
  const transferId = randomUUID();
  const startedAt = Date.now();
  const timing: TransferTiming = {};
  let backgroundedDuringTransfer = isBackgrounded();
  // The engine's own teardown subscription drives the pause/failure decision;
  // this one only records the fact for telemetry, which is why it reads the
  // guard rather than trusting the transition — and why there is no second
  // react-native AppState listener anywhere in this file.
  const unsubscribeTeardown = onTeardown(() => {
    if (isBackgrounded()) {
      backgroundedDuringTransfer = true;
    }
  });
  const emitTransfer = (
    outcome: ArtifactTransferOutcome,
    extra?: { bytesOnDisk?: number; sizeMismatch?: boolean },
  ): void => {
    reportArtifactTransfer({
      strategy,
      transferId,
      ...(options?.downloadRequest ? { downloadRequest: options.downloadRequest } : {}),
      artifact: artifact.kind,
      ...(artifact.boardType !== undefined ? { boardType: artifact.boardType } : {}),
      ...(artifact.layoutId !== undefined ? { layoutId: artifact.layoutId } : {}),
      outcome,
      wireBytes: artifact.entry.bytes,
      ...(expectedDecodedBytes !== undefined ? { expectedDecodedBytes } : {}),
      ...(extra?.bytesOnDisk !== undefined ? { bytesOnDisk: extra.bytesOnDisk } : {}),
      wallMs: Date.now() - startedAt,
      ...timing,
      backgroundedDuringTransfer,
      resumed: false,
      ...(extra?.sizeMismatch !== undefined ? { sizeMismatch: extra.sizeMismatch } : {}),
    });
  };

  let transferring: string | undefined;
  try {
    const storage = prepareSnapshotStorage(artifact, artifact.label, options?.gradesKeysInUse);
    const { directory, destination } = storage;
    if (storage.reused) {
      return { filePath: toSqlitePath(destination.uri), reused: true };
    }

    transferring = destination.uri;
    holdSnapshot(transferring);
    try {
      directory.create({ intermediates: true, idempotent: true });
    } catch (error) {
      throw new Error(`snapshot download: failed to create cache directory: ${formatError(error)}`, { cause: error });
    }

    let downloaded: File;
    try {
      // Progress and cancellation ride the permanent DownloadTask path. Progress
      // is required for a truthful large-download UI; signal still lets a board
      // removal or sign-out stop bytes that can no longer be used.
      downloaded = await runTransfer({
        strategy,
        url: artifact.entry.url,
        destination,
        signal: options?.signal,
        onProgress: options?.onProgress,
        startedAt,
        timing,
      });
    } catch (error) {
      emitTransfer(options?.signal?.aborted === true ? 'aborted' : 'failed');
      // iOS's background URLSession can surface this response-decoding failure
      // before AppState delivers a background transition as well as while the
      // app is suspended. Check the native error code when available and
      // known localized descriptions on older builds. Lifecycle timing is
      // recorded separately and does not decide the classification.
      if (strategy === 'task-background' && isSnapshotBackgroundDecodeError(error)) {
        throw new SnapshotBackgroundTransferInterruptedError(
          `snapshot download: background transfer interrupted for ${artifact.label}: ${formatError(error)}`,
          { cause: error },
        );
      }
      const message = `snapshot download: transfer failed for ${artifact.label}: ${formatError(error)}`;
      const classified = classifySnapshotTransferFailure(error);
      if (
        classified?.reason === 'network' ||
        classified?.reason === 'http-range' ||
        classified?.reason === 'artifact-missing'
      ) {
        throw new SnapshotTransferError(classified.reason, message, { cause: error });
      }
      throw new Error(message, { cause: error });
    }

    if (artifact.entry.contentEncoding === 'gzip') {
      let stillCompressed: boolean;
      try {
        stillCompressed = await looksGzipCompressed(downloaded);
      } catch (error) {
        // Can't verify the body — treat it as untrustworthy, same as a failed
        // download. This was the last path that still `return null`ed, and it is
        // the one that reported `cause: null` to Sentry (issue #4238).
        safeDeleteFile(downloaded);
        emitTransfer('failed');
        throw new Error(
          `snapshot download: could not verify artifact encoding for ${artifact.label}: ${formatError(error)}`,
          { cause: error },
        );
      }
      if (stillCompressed) {
        safeDeleteFile(downloaded);
        // Expected behaviour is that the native HTTP stack (NSURLSession /
        // OkHttp) auto-decodes a gzip Content-Encoding while downloading — this
        // path should be rare-to-never (validated on Android/OkHttp and iOS 26.5.2
        // before the fleet was cut over to the gzip prefix). Report it as a handled
        // error (not just a dev warning) so a real pattern shows up in Sentry —
        // it's now the live download path, and a spike here is the cutover's
        // rollback signal, including for the background-URLSession rollout (a
        // background session runs out of nsurlsessiond, a different process from
        // the in-process sessions the gzip cutover was validated against).
        reportHandledError(
          new Error('snapshot artifact arrived still gzip-compressed (Content-Encoding was not auto-decoded)'),
          {
            tags: { source: 'offline-sync', kind: 'snapshot-bootstrap' },
            extra: { ...artifact.telemetryExtra, strategy },
          },
        );
        emitTransfer('failed');
        throw new SnapshotPermanentMissError('snapshot artifact arrived still gzip-compressed');
      }
    }

    // The exact decoded-size gate (issue #4394). `uncompressedBytes` is the
    // SQLite file's own byte length (the export writes `rawBuffer.length`), so
    // this is unambiguous — and it is the one check that fires BEFORE the
    // sidecar is written, so a short or mixed-byte-space body can never be
    // retained, reused or ATTACHed. Deliberately AFTER the gzip sniff: a body
    // that is still compressed must keep reporting `permanent-miss`.
    const bytesOnDisk = downloaded.size;
    if (expectedDecodedBytes !== undefined && bytesOnDisk !== expectedDecodedBytes) {
      safeDeleteFile(downloaded);
      reportHandledError(new Error('snapshot artifact size mismatch'), {
        tags: { source: 'offline-sync', kind: 'snapshot-bootstrap' },
        extra: {
          ...artifact.telemetryExtra,
          strategy,
          expectedDecodedBytes,
          bytesOnDisk,
        },
      });
      emitTransfer('failed', { bytesOnDisk, sizeMismatch: true });
      throw new SnapshotArtifactTruncatedError(
        `snapshot download: short body for ${artifact.label} ` +
          `(expected ${expectedDecodedBytes} bytes, got ${bytesOnDisk})`,
      );
    }

    // Report the successful transfer even if the import-space check then
    // refuses to hand the file to SQLite. The next attempt can reuse it.
    emitTransfer('completed', {
      bytesOnDisk,
      ...(expectedDecodedBytes !== undefined ? { sizeMismatch: false } : {}),
    });
    try {
      storage.finishDownload(downloaded, bytesOnDisk);
    } catch (error) {
      throw new SnapshotPostTransferError(error);
    }
    // The engine now owns the completed file until release or deletion.
    transferring = undefined;
    return { filePath: toSqlitePath(downloaded.uri) };
  } finally {
    if (transferring) {
      unholdSnapshot(transferring);
    }
    unsubscribeTeardown();
  }
}

async function downloadArtifact(
  entry: SnapshotManifestEntry,
  options?: SnapshotDownloadOptions,
): Promise<SnapshotArtifactHandle | null> {
  return downloadSnapshotFile(
    {
      label: `${entry.boardType}:${entry.layoutId}`,
      entry,
      telemetryExtra: { boardType: entry.boardType, layoutId: entry.layoutId, url: entry.url },
      kind: 'layout',
      boardType: entry.boardType,
      layoutId: entry.layoutId,
    },
    options,
  );
}

/**
 * The layout's separate Boardsesh-grades artifact (issue #4310). Small next to
 * the climbs file — a few MB against ~100 — but it removes hundreds of serial
 * authenticated GraphQL pages from every Kilter and Tension download.
 *
 * The filename is derived from the artifact KEY rather than from a board/layout
 * pair, because the manifest's grades block does not carry them; the key is
 * already content-addressed by build stamp, so it is unique per build.
 */
async function downloadGradesArtifact(
  artifact: SnapshotGradesArtifact,
  options?: SnapshotDownloadOptions,
): Promise<{ filePath: string } | null> {
  return downloadSnapshotFile(
    {
      label: `grades ${artifact.key}`,
      entry: artifact,
      telemetryExtra: { gradesKey: artifact.key, url: artifact.url },
      kind: 'grades',
    },
    options,
  );
}

export const mobileSnapshotSource: SnapshotSource = {
  fetchManifest,
  downloadArtifact,
  downloadGradesArtifact,
  deleteArtifact,
  releaseArtifact,
};
