// One pull cycle shares each layout's transfers across the requested sizes.
import type { SnapshotBootstrapFailureReason } from './bootstrap-failure-reason';
import type { SnapshotArtifactHandle } from './snapshot-bootstrap';

export type LayoutDownloadRecord = {
  file: SnapshotArtifactHandle | null;
  cause: unknown;
  permanentMiss: boolean;
  downloadMs: number;
  /** Set when THIS phase cancelled the transfer, so a cleared flag can't relabel it a failure. */
  abortedReason: SnapshotBootstrapFailureReason | null;
  /**
   * Telemetry only (issue #4390): the app went to the background at some
   * point during this transfer. Deliberately NOT part of the pause/failure
   * decision — see `suspensionWindowOpen` in the pull client for that test.
   */
  backgroundedDuringTransfer: boolean;
};

export type GradesDownloadRecord = {
  key: string;
  controller: AbortController;
  promise: Promise<{ file: { filePath: string } | null; cause: unknown }>;
  startedInForeground: boolean;
  aborted: boolean;
  abortedReason: SnapshotBootstrapFailureReason | null;
  suspensionWindowOpen: boolean;
  progressScopeKey: string | null;
  fraction: number | null;
};
