// What `console` prints for code that has no backend logger: the sync packages,
// `graphql-ws`, and Sentry when it reports a crash or an unhandled rejection. Only
// pure functions are imported, so `instrument.ts` can load it before the OTel patching.
import { withoutQueryValues, wordsOf } from '@boardsesh/db/client/redact-log-values';

/** The rest, `trace` and `assert` for two, print through one of these. */
const PRINTING_METHODS = ['debug', 'dir', 'dirxml', 'error', 'info', 'log', 'warn'] as const;

/** What is left of a line that can't be read or printed: what its errors say. */
function wordsOnly(args: unknown[]): unknown[] {
  const words = args.map((arg) => (arg instanceof Error ? wordsOf(arg) : undefined));
  return ['This log line could not be printed safely', ...words.filter((said) => said !== undefined)];
}

/**
 * Takes the values of a failed query out of everything printed from here on (#9165).
 * Every other argument is passed on as it came. Call it before `Sentry.init`, which
 * prints crashes, and before anything that wraps the console and keeps what it finds.
 */
export function keepQueryValuesOffConsole(target: Console = console): void {
  for (const method of PRINTING_METHODS) {
    const print = target[method].bind(target) as (...args: unknown[]) => void;
    target[method] = (...args: unknown[]) => {
      try {
        print(...withoutQueryValues(args));
      } catch {
        // An object can fail to print itself too, its copy without a private field for one.
        print(...wordsOnly(args));
      }
    };
  }
}
