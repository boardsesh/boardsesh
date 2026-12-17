// Telemetry for the local-write retry ladder (issue #4315).
//
// A contended local SQLite write is invisible today unless it is a tick: the
// tick path reports to Sentry, but a favorite or follow whose transaction throws
// just rejects, the heart reverts, and nobody learns. This binds the shared
// ladder's `onSettled` seam to one PostHog event so every table's contention
// shows up in the same chart.
//
// Clean writes stay silent. Ordered toggles that expire before entering the
// ladder report zero attempts and the full wait since the tap. Once admitted,
// only the ladder reports, and only if the first attempt threw.

import {
  isDatabaseLockedError,
  type LocalWriteRetryOptions,
  type LocalWriteRetryOutcome,
  type WriteQueueTimeoutError,
} from '@boardsesh/offline-sync';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../lib/analytics';
import { isOnline } from './offline-sync-adapter';
import { getJsRestartCount } from '../lib/launch-reload-window';

/** A failed report must never change a write's result or strand a waiter. */
export function reportLocalWriteFailure(
  tableName: string,
  operation: 'create' | 'update' | 'delete',
  failure: LocalWriteRetryOutcome | { error: WriteQueueTimeoutError; elapsedMs: number },
): void {
  const retry = 'attempts' in failure ? failure : undefined;
  try {
    track(SHARED_EVENTS.OfflineLocalWriteAttemptFailed, {
      tableName,
      operation,
      attempts: retry?.attempts ?? 0,
      elapsedMs: failure.elapsedMs,
      outcome: retry?.recovered ? 'recovered' : 'exhausted',
      isLockError: isDatabaseLockedError(failure.error),
      wasOffline: !isOnline(),
      // Above zero, this runtime came from a reload. On Android a lock that
      // never frees after one is a transaction the old runtime left open (#6689).
      jsRestartCount: getJsRestartCount(),
    });
  } catch (reportError) {
    if (__DEV__) {
      console.warn('[LocalWriteTelemetry] attempt-failed report failed:', reportError);
    }
  }
}

export function localWriteRetryOptions(
  tableName: string,
  operation: 'create' | 'update' | 'delete',
): Pick<LocalWriteRetryOptions, 'onSettled'> {
  return { onSettled: (outcome) => reportLocalWriteFailure(tableName, operation, outcome) };
}
