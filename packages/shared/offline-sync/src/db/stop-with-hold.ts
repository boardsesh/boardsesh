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
      if (args[0] !== 'ROLLBACK') {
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
    stopIfLost();
    if (stopped) {
      // Its transaction rolls back. With no statement running this does nothing.
      connection.interruptSync?.();
    }
  });
  try {
    const result = await task(guarded);
    // The caller commits after this, and that is a statement too.
    admit();
    return result;
  } catch (error) {
    throw stopped ?? error;
  } finally {
    stopListening();
  }
}
