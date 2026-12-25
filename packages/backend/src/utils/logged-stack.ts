import { withoutQueryValues, wordsOf } from '@boardsesh/db/client/redact-log-values';

function printedStack(error: Error): string {
  try {
    const { stack, name, message } = withoutQueryValues(error);
    return stack ?? `${name}: ${message}`;
  } catch {
    return wordsOf(error)?.stack ?? 'This error could not be printed safely';
  }
}

/**
 * The stack of an error, as an argument for a log call:
 * `logger.error('Publish failed:', new LoggedStack(error))`.
 *
 * For a caller that reports to Sentry itself, or not at all: `SentryWinstonTransport`
 * sends every `Error` it is given. Don't pass `error.stack` instead. The logger then
 * has only text, where the frames of a failed query can't be told from its values,
 * so it drops both.
 */
export class LoggedStack {
  readonly #stack: string;

  constructor(error: Error) {
    this.#stack = printedStack(error);
  }

  toString(): string {
    return this.#stack;
  }
}
