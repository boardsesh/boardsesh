// One low-cardinality answer to "why did this board's fast download not finish?".
//
// The download funnel (issue #4316) could say THAT a scope failed and at which
// stage, but not why — so a board that never finished looked identical whether the
// artifact was corrupt, the phone went in a pocket, or SQLite refused the write.
// Diagnosing Sentry BOARDSESH-D7 took an hour of cross-referencing PostHog against
// Sentry for exactly that reason, and the answer ("a lock, on a path nobody
// suspected") was a single string the funnel could have carried all along.
//
// Deliberately a CLOSED union of coarse buckets, not a message passthrough: this
// rides on an analytics property, and error messages carry file paths, row counts
// and byte offsets — unbounded cardinality that would make the funnel unqueryable.
// The message itself still travels on the same event's `errorMessage`, minus the
// request when a request failed.
//
// Matched on `error.name` rather than `instanceof`, so this module stays free of a
// dependency on snapshot-bootstrap.ts (which imports the reporter type from here).
// The names are set explicitly in each class's constructor and are equally reliable
// across a `.cause` chain the platform rebuilt.

import { classifySqliteLockError } from '../db/lock-errors';
import { classifySnapshotTransferFailure } from './snapshot-transfer-failure';

export type SnapshotBootstrapFailureReason =
  /** A sign-out, or a local purge (removing ANY board), tore the cycle down. */
  | 'aborted-wipe'
  /**
   * The board was REMOVED while its download was still running, so the download
   * is over for good (issue #4406). Distinct from `aborted-wipe`, which a cycle
   * reports whenever it bails and which the same scope can collect many times
   * over one download — a backgrounded phone, a sibling board's removal, a
   * sign-out. This one is emitted once per `Offline Board Download Started`,
   * from the teardown that deletes the marker, so it is the abandonment the
   * funnel is trying to size rather than another interruption.
   */
  | 'abandoned-removed'
  /**
   * Sign-out ended the download (issue #4452). Either the explicit sign-out's
   * wipe deleted the marker along with every other sync_meta row, or a selective
   * sign-out (forced 401, proactive expiry, identity change) emptied
   * `syncEnabledBoards` — which orphans the Started just as thoroughly, because
   * the pull client's board loop only ever visits ENABLED scopes. Same
   * once-per-Started contract as `abandoned-removed`.
   */
  | 'abandoned-signed-out'
  /**
   * The climber turned the board OFF while its download was still running
   * (issue #4452), from My Boards. Nothing is deleted — the rows and checkpoints
   * stay so a re-enable resumes instantly — but the scope leaves
   * `syncEnabledBoards`, so no future cycle will finish THIS download. A
   * re-enable opens a fresh funnel rather than resuming this one, which is the
   * only reading that keeps Started → Completed a real ratio.
   */
  | 'abandoned-disabled'
  /** The app went to the background mid-cycle. Resumes on the next foreground. */
  | 'aborted-background'
  /** SQLITE_BUSY / SQLITE_LOCKED — contention, not a broken database. */
  | 'database-locked'
  /** The artifact predates this client's schema; tonight's export rebuilds it. */
  | 'schema-stale'
  /** The artifact's scoped watermark sits behind what this scope already crawled. */
  | 'watermark-regression'
  /** The source declared the artifact unusable on this device. */
  | 'permanent-miss'
  /** `quick_check` failed, `snapshot_meta` was missing/mismatched, or the row count did not add up. */
  | 'artifact-invalid'
  /** The transfer finished but the body was the wrong length — a cut-short response, not corrupt bytes. */
  | 'artifact-truncated'
  /** iOS's background URLSession could not decode the response body; retry as transport. */
  | 'background-transfer-decode'
  /** The artifact request received HTTP 416; retry without claiming the device is offline. */
  | 'http-range'
  /** The downloaded cache file disappeared before it could be read. */
  | 'artifact-missing'
  /** Offline, or the connection dropped. The normal state of a phone on a plane. */
  | 'network'
  /** Nothing above matched — the bucket that should stay near zero. */
  | 'unknown'
  /**
   * The bootstrap phase left a scope with no terminal event, and nothing explains
   * it: no teardown, and no error anyone caught (issue #4316). Never returned by
   * the classifier below — only `download-funnel-guard.ts` sets it, from its
   * `finally`, when a `break` / `continue` / `return` nobody registered ends an
   * attempt. It is the one reason that means "the code has a hole", which is why
   * it is the one abort-shaped exit that still goes to Sentry.
   */
  | 'unknown-exit';

/** Substrings of the errors `verifySnapshotMeta` and the integrity check raise. */
const ARTIFACT_INVALID_MARKERS = [
  'quick_check failed',
  'snapshot_meta missing row',
  'format_version',
  'truncated artifact',
  'no shared',
];

/**
 * Bucket a bootstrap failure's cause.
 *
 * Order matters. The named error classes are checked first because they are exact;
 * the lock test comes before the message tests because a lock failure surfacing
 * through `finalizeAsync` carries no shape of its own; `network` comes last of the
 * positive tests because its matcher is the broadest.
 */
export function classifySnapshotBootstrapFailure(cause: unknown): SnapshotBootstrapFailureReason {
  const name = cause instanceof Error ? cause.name : null;
  if (name === 'SnapshotWipedError') {
    return 'aborted-wipe';
  }
  if (name === 'SnapshotYieldedError') {
    return 'aborted-background';
  }
  if (name === 'SnapshotSchemaStaleError') {
    return 'schema-stale';
  }
  if (name === 'SnapshotSchemaCompatibilityError') {
    return 'artifact-invalid';
  }
  if (name === 'SnapshotWatermarkRegressionError') {
    return 'watermark-regression';
  }
  if (name === 'SnapshotPermanentMissError') {
    return 'permanent-miss';
  }
  if (classifySqliteLockError(cause).locked) {
    return 'database-locked';
  }

  const transferFailure = classifySnapshotTransferFailure(cause);
  if (transferFailure && transferFailure.reason !== 'network') {
    return transferFailure.reason;
  }

  const resolveMessage = () => {
    if (cause instanceof Error) {
      return cause.message;
    }
    if (typeof cause === 'string') {
      return cause;
    }
    return '' as const;
  };
  const message = resolveMessage();
  if (ARTIFACT_INVALID_MARKERS.some((marker) => message.includes(marker))) {
    return 'artifact-invalid';
  }

  if (transferFailure) {
    return transferFailure.reason;
  }
  return 'unknown';
}
