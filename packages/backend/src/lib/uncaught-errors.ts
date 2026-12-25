/**
 * Prints the error a process ends on through `console`, which leaves the values of a
 * failed query out (`redact-console`), and ends it with the exit code Node gives. On
 * its own Node prints such an error past `console`. An unhandled rejection comes here
 * as well.
 *
 * Call it after `Sentry.init`. Where Sentry is on it adds nothing: Sentry's handlers
 * print through `console` too, and they only end the process when no one else listens.
 */
export function printUncaughtErrors(): void {
  if (process.listenerCount('uncaughtException') > 0) {
    return;
  }
  process.on('uncaughtException', (error) => {
    try {
      // oxlint-disable-next-line no-console -- the logger may not get its line out before the exit
      console.error(error);
    } finally {
      process.exit(1);
    }
  });
}
