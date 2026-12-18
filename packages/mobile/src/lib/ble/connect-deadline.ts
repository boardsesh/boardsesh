import { setBackgroundSafeTimeout } from './background-safe-timeout';

// The connect stage waits on the native clock as well as the JS one, so a
// connect from the session notification's bulb (#7038) still gets its retry and
// still ends on time while Android has paused JS timers. iOS gets the plain JS
// timer from the same helper.
export const backgroundSafeDelay = (ms: number) =>
  new Promise<void>((resolve) => {
    setBackgroundSafeTimeout(resolve, ms);
  });

type DeadlineSettlement<T> =
  | { kind: 'fulfilled'; result: T }
  | { kind: 'rejected'; error: unknown }
  | { kind: 'deadline' };

/**
 * Settle one connect-stage operation without extending the stage's shared
 * deadline. Both fulfillment and rejection handlers stay attached after the
 * deadline wins, so a late native promise cannot become an unhandled rejection.
 */
export async function settleBeforeDeadline<T>(
  operation: () => Promise<T>,
  deadlineMs: number,
): Promise<DeadlineSettlement<T>> {
  const remainingMs = deadlineMs - performance.now();
  if (remainingMs <= 0) {
    return { kind: 'deadline' };
  }

  let cancelDeadline: (() => void) | null = null;
  const operationSettlement = Promise.resolve()
    .then(operation)
    .then(
      (result): DeadlineSettlement<T> => ({ kind: 'fulfilled', result }),
      (error: unknown): DeadlineSettlement<T> => ({ kind: 'rejected', error }),
    );
  const deadlineSettlement = new Promise<DeadlineSettlement<T>>((resolve) => {
    cancelDeadline = setBackgroundSafeTimeout(() => resolve({ kind: 'deadline' }), remainingMs);
  });

  return Promise.race([operationSettlement, deadlineSettlement]).finally(() => {
    cancelDeadline?.();
  });
}

// What is left of the connect budget, in whole milliseconds, for ble-plx's
// native connect timeout (#7038). Rounded up and never below 1: ble-plx reads
// an integer, and a 0 would time the attempt out before it began.
export function remainingNativeTimeoutMs(deadlineMs: number): number {
  return Math.max(1, Math.ceil(deadlineMs - performance.now()));
}

export function connectionTimeoutError(): Error {
  return new Error('Connection timed out — board may be powered off');
}
