import 'server-only';
import * as Sentry from '@sentry/nextjs';

export type ClimbPerformanceStage =
  | 'climb.read'
  | 'climb.db'
  | 'climb.angles.read'
  | 'climb.angles.db'
  | 'climb.related'
  | 'climb.page.prepare';

/** Fixed names only: never add climb identities or share capabilities to timing spans. */
export function withClimbStage<Result>(stage: ClimbPerformanceStage, read: () => Result): Result {
  // Existing request sampling owns the budget. Scripts and unsampled requests
  // execute normally without introducing a new transaction or child span.
  if (!Sentry.getActiveSpan()?.isRecording()) {
    return read();
  }
  return Sentry.startSpan({ name: stage, op: 'function', onlyIfParent: true }, read);
}
