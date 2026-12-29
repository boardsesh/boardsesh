import { getSqliteWriteSite, getWriteLockSource } from '@boardsesh/offline-sync';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { getErrorStatus, isNetworkError, isServerUnavailableError } from '@boardsesh/offline-sync/error-classification';
import { getConnectivitySnapshot } from '../lib/connectivity/connectivity-store';
import { reportHandledError } from '../lib/error-reporting';
import { getJsRestartCount } from '../lib/launch-reload-window';
import { isOfflineEngineEnabled } from '../lib/offline-engine';
import { track } from '../lib/analytics';
import { getSyncStatusSnapshot } from '../sync/sync-status';

/**
 * The bucket a failed cycle is grouped by. `server_unavailable` (#4862) is the
 * one that had no home before: a 502/503/504, or any failure while the
 * connectivity store has already CONFIRMED the backend is down, used to land in
 * `server` or `exception` next to real defects. Splitting it out is what makes
 * "the backend was out for nine minutes" legible as an outage rather than a
 * spike of sync bugs — and it wins over `network`, because an outage we have
 * confirmed is a better answer than a transport guess made from error prose.
 */
function classifyCycleErrorKind(error: unknown, expected: boolean, status: number | null): string {
  if (error instanceof Error && error.name === 'AbortError') {
    return 'aborted';
  }
  // `reason`, not `backend`: it is already gated on the kill switch, and it has
  // resolved a captive portal or a dead uplink to `device_offline` rather than
  // blaming our server for the phone's problem.
  if (isServerUnavailableError(error) || getConnectivitySnapshot().reason === 'backend_unreachable') {
    return 'server_unavailable';
  }
  if (expected) {
    return 'network';
  }
  if (status !== null) {
    return 'server';
  }
  return error instanceof Error ? 'exception' : 'non-error';
}

// A failed cycle is recoverable — the scheduler retries after 30 seconds — but
// it still needs an operational terminal event. Artifact events alone cannot
// reveal whether the later deletion/user-data/board-data handoff failed, which
// made the multi-board "Waiting to download" incident look like a CDN wedge.
export const warnCycleError = (error: unknown) => {
  const syncStatus = getSyncStatusSnapshot();
  // A drain can throw before this cycle emits progress. Do not attribute that
  // error to the idle frame left by the previous completed cycle.
  const progress = syncStatus.isSyncing ? syncStatus.progress : null;
  const expected = isNetworkError(error);
  const status = getErrorStatus(error);
  const errorKind = classifyCycleErrorKind(error, expected, status);
  const phase = progress?.phase ?? null;
  const currentTable = progress?.currentTable ?? null;
  // Which sync write lost the SQLite lock, when that is what ended the
  // cycle (#5851). The stack stops at expo's CodedError, so without this the
  // statement that lost is a guess.
  const sqliteWriteSite = getSqliteWriteSite(error);
  // The final error can differ from the first contention on the retry event.
  const lockSource = sqliteWriteSite ? getWriteLockSource(error) : null;
  const errorSignature = [phase, currentTable, errorKind, status, sqliteWriteSite, lockSource].join('|');
  const now = Date.now();
  const shouldReport =
    errorSignature !== lastCycleErrorSignature || now < lastCycleErrorAt || now - lastCycleErrorAt >= 300_000;
  if (shouldReport) {
    track(SHARED_EVENTS.OfflineSyncCycleFailed, {
      phase,
      currentTable,
      documentsProcessed: progress?.documentsProcessed ?? 0,
      expected,
      status,
      errorKind,
      offlineEngineEnabled: isOfflineEngineEnabled(),
      // Above zero, this runtime came from a reload; on Android a lock that never
      // frees after one is a transaction the old runtime left open (#6689).
      jsRestartCount: getJsRestartCount(),
      // Absent rather than null when no background write lost the lock, so every
      // older failure shape is unchanged.
      ...(sqliteWriteSite ? { sqliteWriteSite } : {}),
      ...(lockSource ? { lockSource } : {}),
    });
    lastCycleErrorSignature = errorSignature;
    lastCycleErrorAt = now;
  }

  // Expected reachability failures remain out of Sentry: a phone moving between
  // networks is routine and PostHog now carries the retry/funnel signal. A
  // non-transport throw means the engine/database itself failed and deserves a
  // searchable handled exception as well.
  if (!expected && shouldReport) {
    reportHandledError(error, {
      tags: {
        source: 'offline-sync',
        kind: 'cycle',
        phase: progress?.phase ?? 'unknown',
        ...(sqliteWriteSite ? { sqliteWriteSite } : {}),
        ...(lockSource ? { lock_source: lockSource } : {}),
      },
      extra: {
        currentTable: progress?.currentTable ?? null,
        documentsProcessed: progress?.documentsProcessed ?? 0,
      },
    });
  }

  if (__DEV__) {
    console.warn('[Sync] Sync cycle failed:', error instanceof Error ? error.message : 'unknown');
  }
};

let lastCycleErrorSignature: string | null = null;
let lastCycleErrorAt = 0;

/** Test-only reset for the cycle-error telemetry throttle. */
export function __resetCycleErrorDedupeForTests(): void {
  lastCycleErrorSignature = null;
  lastCycleErrorAt = 0;
}
