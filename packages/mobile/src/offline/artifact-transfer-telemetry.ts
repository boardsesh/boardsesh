// `Offline Artifact Transfer` — one event per attempted transfer (#4394).
// Failures and cancellations can precede the first byte.
//
// The download funnel cannot answer "how fast is this device downloading?":
// `Offline Board Download Completed` fires at SCOPE completion, omits
// `downloadMs` whenever the delta pull lands in a later cycle, and carries no
// transport dimension. A reused artifact emits nothing here.
//
// Every prop is ABSENT when unknown, never zero — a 0 kbit/s row and a row with
// no measurement are different facts, and only one of them is a slow download.

import type { DownloadRequestCorrelation } from '@boardsesh/offline-sync';
import { downloadTransferProperties, sampleDownloadStorage } from './download-request-telemetry';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../lib/analytics';
import { isOfflineEngineEnabled } from '../lib/offline-engine';
import { getLastKnownMetered } from './offline-sync-adapter';
import type { SnapshotDownloadStrategy } from './download-strategy';

export type ArtifactTransferOutcome = 'completed' | 'failed' | 'aborted';

export type ArtifactTransferReport = {
  strategy: SnapshotDownloadStrategy;
  /** One physical attempt; shared layout consumers must not sum it per scope. */
  transferId?: string;
  downloadRequest?: DownloadRequestCorrelation;
  artifact: 'layout' | 'grades';
  /** Layout artifacts only — a grades manifest block carries neither. */
  boardType?: string;
  layoutId?: number;
  outcome: ArtifactTransferOutcome;
  /** The stored object size: the scale the confirm dialog and the progress bar quote. */
  wireBytes: number;
  expectedDecodedBytes?: number;
  bytesOnDisk?: number;
  wallMs: number;
  firstByteMs?: number;
  /** Time in downloadAsync, excluding local preparation and validation. */
  taskMs?: number;
  /** Time from downloadAsync to the first positive progress callback seen by JS. */
  taskFirstProgressMs?: number;
  backgroundedDuringTransfer: boolean;
  /** Reserved for the resume follow-up; always false today. */
  resumed: boolean;
  /** Only ever set when `expectedDecodedBytes` was known and could be compared. */
  sizeMismatch?: boolean;
};

// The manifest gives a completed object's encoded size. Partial transfers
// and decoded progress frames cannot supply that numerator.
function transferKbps(report: ArtifactTransferReport, durationMs: number | undefined): number | undefined {
  if (report.outcome !== 'completed' || durationMs === undefined || durationMs <= 0) {
    return undefined;
  }
  return Math.round((report.wireBytes * 8) / durationMs);
}

export function reportArtifactTransfer(report: ArtifactTransferReport): void {
  const metered = getLastKnownMetered();
  const wireKbps = transferKbps(report, report.wallMs);
  // Keep the historical wall rate unchanged. A delayed JS wake-up makes
  // downloadAsync's observed duration unreliable for speed comparisons.
  const taskKbps = report.backgroundedDuringTransfer ? undefined : transferKbps(report, report.taskMs);
  track(SHARED_EVENTS.OfflineArtifactTransfer, {
    ...downloadTransferProperties(report.downloadRequest),
    ...(report.transferId ? { transferId: report.transferId } : {}),
    strategy: report.strategy,
    artifact: report.artifact,
    ...(report.boardType !== undefined ? { boardType: report.boardType } : {}),
    ...(report.layoutId !== undefined ? { layoutId: report.layoutId } : {}),
    outcome: report.outcome,
    wireBytes: report.wireBytes,
    ...(report.expectedDecodedBytes !== undefined ? { expectedDecodedBytes: report.expectedDecodedBytes } : {}),
    ...(report.bytesOnDisk !== undefined ? { bytesOnDisk: report.bytesOnDisk } : {}),
    wallMs: report.wallMs,
    ...(report.firstByteMs !== undefined ? { firstByteMs: report.firstByteMs } : {}),
    ...(wireKbps !== undefined ? { wireKbps } : {}),
    ...(report.taskMs !== undefined ? { taskMs: report.taskMs } : {}),
    ...(report.taskFirstProgressMs !== undefined ? { taskFirstProgressMs: report.taskFirstProgressMs } : {}),
    ...(taskKbps !== undefined ? { taskKbps } : {}),
    backgroundedDuringTransfer: report.backgroundedDuringTransfer,
    resumed: report.resumed,
    ...(report.sizeMismatch !== undefined ? { sizeMismatch: report.sizeMismatch } : {}),
    ...(metered !== null ? { metered } : {}),
    offlineEngineEnabled: isOfflineEngineEnabled(),
  });
  if (report.downloadRequest) {
    sampleDownloadStorage(report.downloadRequest, `transfer-${report.outcome}`);
  }
}
