import util from 'node:util';
import { createLogger, format, transports, type Logger, type LoggerOptions } from 'winston';
import { withoutQueryValues, wordsOf } from '@boardsesh/db/client/redact-log-values';
import { LoggedStack } from './logged-stack';
import { SentryWinstonTransport } from './sentry-transport';

// Explicit annotation prevents TS2742 from inferring a path through the
// package manager's isolated virtual-store install layout.
type FormatFactory = ReturnType<typeof format>;

type Format = ReturnType<FormatFactory>;

type InstanceIdProvider = () => string | null;

const SERVICE = 'backend';

const UNPRINTABLE = 'This log line could not be printed safely';

let instanceIdProvider: InstanceIdProvider | null = null;

export function setInstanceIdProvider(provider: InstanceIdProvider | null): void {
  instanceIdProvider = provider;
}

// Winston's own keys on every record: the level as it was asked for, and the
// arguments behind the message.
const LEVEL = Symbol.for('level');
const SPLAT = Symbol.for('splat');
const TRAILING_ERROR = Symbol('boardsesh.trailingError');
// Global-registry symbol so SentryWinstonTransport can read the same key
// without an import cycle between logger.ts and sentry-transport.ts.
const ERROR_INSTANCE = Symbol.for('boardsesh.errorInstance');
// The message before the other arguments were printed behind it, for the same
// transport: metadata stays in our own logs.
const LOGGED_MESSAGE = Symbol.for('boardsesh.loggedMessage');

type LoggerInfoRecord = Record<string | symbol, unknown>;

type ErrorDetails = {
  name: string;
  message: string;
  stack?: string;
};

function errorDetails(error: Error): ErrorDetails {
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
  };
}

/** What `read` returns, or undefined when it throws: a getter can. */
function readable<TValue>(read: () => TValue): TValue | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** The error behind a record that `SentryWinstonTransport` looks for, still the caller's own. */
function liveErrorOf(record: LoggerInfoRecord): Error | undefined {
  const splat = record[SPLAT];
  const candidates: unknown[] = [record[ERROR_INSTANCE], ...(Array.isArray(splat) ? splat : []), record.error];
  return candidates.find((candidate) => candidate instanceof Error);
}

/**
 * Takes the values of a failed query out of the record (#9165). First in line, so
 * every later step prints from the copy and no call site has to remember it. The
 * live error stays on the record for Sentry, which has a step of its own.
 */
const queryValuesFormat: FormatFactory = format((info) => {
  const record = info as LoggerInfoRecord;
  const redacted = withoutQueryValues(record);
  if (redacted === record) {
    return info;
  }
  if (Array.isArray(record[SPLAT])) {
    // Winston has merged the fields of the first argument into the record, so it
    // looks like the error. Its message has the caller's own words in front.
    const { message, splat } = withoutQueryValues({ message: record.message, splat: record[SPLAT] });
    redacted.message = message;
    redacted[SPLAT] = splat;
  }
  redacted[LEVEL] = record[LEVEL];
  redacted[ERROR_INSTANCE] = liveErrorOf(record);
  return redacted as typeof info;
});

/**
 * What is left of a line that can't be read or printed: its numbers and booleans, and
 * what the error behind it says. The metadata and the message can hold any text.
 */
function recordWithoutText(record: LoggerInfoRecord): LoggerInfoRecord {
  const bare: LoggerInfoRecord = {
    level: record[LEVEL],
    message: UNPRINTABLE,
    service: SERVICE,
    [LEVEL]: record[LEVEL],
  };
  for (const field of readable(() => Object.keys(record)) ?? []) {
    const value = readable(() => record[field]);
    if (typeof value === 'number' || typeof value === 'boolean') {
      bare[field] = value;
    }
  }
  // An error that is logged alone is the record.
  const liveError = readable(() => liveErrorOf(record)) ?? (record instanceof Error ? record : undefined);
  if (liveError) {
    const words = wordsOf(liveError);
    bare.error = words;
    // Sentry reads the same fields, and sends nothing for an error it can't read.
    bare[ERROR_INSTANCE] = words ? liveError : new Error(UNPRINTABLE);
  }
  return bare;
}

/** A line that can't be formatted comes out without its text, and its error still goes to Sentry. */
function alwaysPrints(pipeline: Format): Format {
  return format((info) => {
    try {
      return pipeline.transform(info, pipeline.options);
    } catch {
      // The live error can be what could not be read, so it is put back behind the last step.
      const { [ERROR_INSTANCE]: liveError, ...bare } = recordWithoutText(info as LoggerInfoRecord);
      const printed = pipeline.transform(bare as typeof info, pipeline.options);
      return typeof printed === 'object' ? Object.assign(printed, { [ERROR_INSTANCE]: liveError }) : printed;
    }
  })();
}

/**
 * The same for what fails before a format runs: winston writes the level on an
 * error that is logged alone, which can be frozen, and reads the fields of the
 * metadata. So `logger.error` and its siblings never throw into the code that logs.
 */
function neverThrows(logger: Logger): Logger {
  const methods = logger as unknown as Record<string, (...args: unknown[]) => Logger>;
  for (const level of Object.keys(logger.levels)) {
    const print = methods[level];
    methods[level] = function (this: Logger | undefined, ...args) {
      try {
        return print.apply(this, args);
      } catch {
        const error = readable(() => (args[1] as { error?: unknown } | undefined)?.error);
        logger.write(recordWithoutText({ ...logger.defaultMeta, error, [LEVEL]: level, [SPLAT]: args }));
        return this ?? logger;
      }
    };
  }
  return logger;
}

// Winston's `Logger.log()` merges the first trailing arg into `info` only when
// it's an object — strings and other primitives are stashed under
// `info[Symbol.for('splat')]` and the default `format.splat()` only consumes
// them when the message has `%s`-style tokens. The old console patch we're
// replacing always emitted every trailing arg, so this format renders leftover
// splat entries while preserving trailing Error details as structured fields.
export const appendSplatFormat: FormatFactory = format((info) => {
  const infoRecord = info as LoggerInfoRecord;
  const splatValue = infoRecord[SPLAT];
  if (!Array.isArray(splatValue)) {
    return info;
  }

  delete infoRecord[SPLAT];
  if (splatValue.length === 0) {
    return info;
  }

  infoRecord[LOGGED_MESSAGE] = info.message;
  // Preserve the live Error reference for SentryWinstonTransport. The `error`
  // field below is flattened to a serialisable shape ({ name, message, stack }) for
  // JSON output, which loses `instanceof Error` and any cause chain or custom
  // subclass info. Set before the arguments are printed: printing one can fail.
  infoRecord[ERROR_INSTANCE] ??= splatValue.find((arg) => arg instanceof Error);
  const rendered = splatValue
    .map((arg) => {
      if (arg instanceof Error) {
        infoRecord.error ??= errorDetails(arg);
        infoRecord.stack ??= arg.stack;
        infoRecord[TRAILING_ERROR] = true;
        return arg.stack ?? `${arg.name}: ${arg.message}`;
      }
      if (typeof arg === 'string' || arg instanceof LoggedStack) {
        return String(arg);
      }
      return util.inspect(arg, { depth: 4, breakLength: Infinity });
    })
    .join(' ');
  info.message = `${String(info.message)} ${rendered}`;
  return info;
});

export const instanceIdFormat: FormatFactory = format((info) => {
  const instanceId = instanceIdProvider?.();
  if (instanceId) {
    info.instanceId = instanceId.slice(0, 8);
  }
  return info;
});

const devPrintf = format.printf((info) => {
  const { level, message, instanceId, ...metadata } = info as Record<string, unknown> & {
    level: string;
    message: unknown;
  };
  const hasTrailingError = Boolean((info as LoggerInfoRecord)[TRAILING_ERROR]);
  const rest = Object.fromEntries(
    Object.entries(metadata).filter(
      ([key]) =>
        key !== 'service' &&
        key !== 'pid' &&
        key !== 'timestamp' &&
        (!hasTrailingError || (key !== 'error' && key !== 'stack')),
    ),
  );
  const tag = typeof instanceId === 'string' && instanceId ? `[i:${instanceId}] ` : '';
  const meta = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : '';
  return `${tag}[${level}] ${String(message)}${meta}`;
});

type BackendLoggerOptions = {
  loggerTransports?: LoggerOptions['transports'];
  logLevel?: string;
  nodeEnv?: string;
  processId?: number;
};

export function createBackendLogger(options: BackendLoggerOptions = {}): Logger {
  const isProduction = (options.nodeEnv ?? process.env.NODE_ENV) === 'production';
  return neverThrows(
    createLogger({
      level: options.logLevel ?? process.env.LOG_LEVEL ?? 'info',
      exitOnError: false,
      defaultMeta: { service: SERVICE, pid: options.processId ?? process.pid },
      format: alwaysPrints(
        isProduction
          ? format.combine(
              queryValuesFormat(),
              instanceIdFormat(),
              format.timestamp(),
              format.errors({ stack: true }),
              appendSplatFormat(),
              format.json(),
            )
          : format.combine(queryValuesFormat(), instanceIdFormat(), appendSplatFormat(), format.colorize(), devPrintf),
      ),
      transports: options.loggerTransports ?? [
        new transports.Console({ stderrLevels: ['error', 'warn'] }),
        new SentryWinstonTransport({ nodeEnv: options.nodeEnv ?? process.env.NODE_ENV }),
      ],
    }),
  );
}

export const logger = createBackendLogger();
