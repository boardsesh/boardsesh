// Stops the work on one connection the moment the background hold it runs under ends.
//
// The system gives half a second between the end of the hold and suspending the
// app, and a SQLite statement in flight as that happens crashes in expo-sqlite
// (Sentry BOARDSESH-AN). Reading the guard between transactions is not enough:
// one statement can move thousands of rows, and `quick_check` reads a whole file.

import type { SqlExecutor } from '../database';
import { onTeardown } from '../mutation-queue/background-guard';

/** The work stopped because its hold ended. Nothing of the open transaction is kept, and nothing failed. */
export class HoldEndedError extends Error {
  constructor() {
    super('stopped: the background hold ended');
    this.name = 'HoldEndedError';
  }
}

/** How often a statement that is still there is interrupted again. */
export const INTERRUPT_AGAIN_MS = 25;

/**
 * Runs `task` on a connection that takes no statement but ROLLBACK once the hold
 * is lost, and interrupts the statement in flight. Rejects with the error from
 * `stopWith` then, whatever the task made of it.
 *
 * `hasLostHold` must be false for work no hold covered: that finishes as always.
 */
export async function stopWithHold<Result>(
  connection: SqlExecutor,
  hasLostHold: () => boolean,
  task: (guarded: SqlExecutor) => Promise<Result>,
  stopWith: () => Error = () => new HoldEndedError(),
): Promise<Result> {
  // Kept, not read again: the app can be back before the task has unwound.
  let stopped: Error | null = null;
  let interrupting: ReturnType<typeof setInterval> | undefined;
  const stopInterrupting = (): void => clearInterval(interrupting);
  const interrupt = (): void => {
    try {
      connection.interruptSync?.();
    } catch {
      // A connection that can't be interrupted runs its statement to the end.
    }
  };
  const stopIfLost = (): void => {
    if (!stopped && hasLostHold()) {
      stopped = stopWith();
    }
  };
  const admit = (): void => {
    stopIfLost();
    if (stopped) {
      throw stopped;
    }
  };
  // `never[]`: the array and the variadic form of each method pass through as they came.
  const guard = <Method extends (...args: never[]) => Promise<unknown>>(method: Method): Method =>
    (async (...args: never[]) => {
      if (args[0] === 'ROLLBACK') {
        // The statement in flight has settled, and this one must run to its end.
        stopInterrupting();
      } else {
        admit();
      }
      return method.apply(connection, args);
    }) as unknown as Method;
  const guarded: SqlExecutor = {
    execAsync: guard(connection.execAsync),
    runAsync: guard(connection.runAsync),
    getFirstAsync: guard(connection.getFirstAsync) as SqlExecutor['getFirstAsync'],
    getAllAsync: guard(connection.getAllAsync) as SqlExecutor['getAllAsync'],
  };

  const stopListening = onTeardown(() => {
    const wasStopped = stopped !== null;
    stopIfLost();
    if (!stopped || wasStopped) {
      return;
    }
    // Its transaction rolls back. SQLite takes no notice while no statement is
    // running, and one that was sent may not have begun: so again, until it is
    // over. Android may hold JS timers back while the app is away, and then the
    // first call is all there is.
    interrupt();
    interrupting = setInterval(interrupt, INTERRUPT_AGAIN_MS);
  });
  try {
    const result = await task(guarded);
    // The caller commits after this, and that is a statement too.
    admit();
    return result;
  } catch (error) {
    throw stopped ?? error;
  } finally {
    stopInterrupting();
    stopListening();
  }
}
