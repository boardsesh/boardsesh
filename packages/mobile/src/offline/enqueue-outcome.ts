import type { EnqueueResult } from '@boardsesh/offline-sync';
import { reportEnqueueRevived, reportEnqueueSuppressed } from './outbox-telemetry';

/**
 * Filled inside the write's transaction and reported after it commits: the report
 * reaches Sentry/PostHog, and neither belongs on a held write lock. A holder
 * object rather than a `let` because TypeScript doesn't track assignments made
 * inside a callback.
 */
export type EnqueueOutcome = { result: EnqueueResult | null };

export function newEnqueueOutcome(): EnqueueOutcome {
  return { result: null };
}

/**
 * Report what the enqueue did, once the write's transaction has committed.
 *
 * Three outcomes, only two of which say anything: a fresh insert is the normal
 * case, a REVIVED dead letter is a recovery worth counting (#4331), and a
 * suppression that still happened is the alarm it always was.
 */
export function reportEnqueueOutcome(tableName: string, operation: 'create' | 'delete', outcome: EnqueueOutcome): void {
  const { result } = outcome;
  if (result === null || result.inserted) {
    return;
  }
  if (result.revived) {
    reportEnqueueRevived(tableName, operation);
    return;
  }
  reportEnqueueSuppressed(tableName, operation, result.existingStatus);
}
