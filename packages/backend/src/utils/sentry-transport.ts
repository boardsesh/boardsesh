import TransportStream from 'winston-transport';
import * as Sentry from '@sentry/node';
import { isProductionSentryEnvironment } from '@boardsesh/db/client/config';
import { markErrorReported } from './sentry-dedupe';

// Mirrors the `Sentry.init({ enabled })` gate in instrument.ts: forward error
// logs only from the production environment. An explicit non-'production'
// SENTRY_ENVIRONMENT (preview / staging deploys — branch-deploy.yml) opts out
// even when NODE_ENV=production, so per-PR backends can't forward error logs to
// the prod Sentry project. Local dev and the test runner are excluded too.
//
// The optional `nodeEnv` seam lets tests assert the gate without mutating
// process.env; when supplied it fully determines the prod-like decision, so a
// test that runs with VITEST=1 can still exercise the "production" branch. The
// SENTRY_ENVIRONMENT opt-out is checked first so the seam can't override it.
function isSentryLoggingEnabled(nodeEnvOverride?: string): boolean {
  const sentryEnvironment = process.env.SENTRY_ENVIRONMENT;
  if (sentryEnvironment && sentryEnvironment !== 'production') {
    return false;
  }
  if (nodeEnvOverride !== undefined) {
    return nodeEnvOverride !== 'development' && nodeEnvOverride !== 'test';
  }
  return isProductionSentryEnvironment();
}

const SPLAT = Symbol.for('splat');
// Mirrors the `ERROR_INSTANCE` symbol set by `appendSplatFormat` in logger.ts.
// Defined via the global Symbol registry so the two modules agree on the key
// without an import cycle.
const ERROR_INSTANCE = Symbol.for('boardsesh.errorInstance');
const LOGGED_MESSAGE = Symbol.for('boardsesh.loggedMessage');

type CaptureExceptionFn = (exception: unknown, hint?: Parameters<typeof Sentry.captureException>[1]) => unknown;

type SentryWinstonTransportOptions = ConstructorParameters<typeof TransportStream>[0] & {
  // Test-only seams. Production code should leave both unset and let the
  // constructor read NODE_ENV / call Sentry directly.
  nodeEnv?: string;
  capture?: CaptureExceptionFn;
};

type LogInfo = {
  level: string;
  message: unknown;
  instanceId?: unknown;
  error?: unknown;
  [key: symbol]: unknown;
};

function extractError(info: LogInfo): Error | null {
  // Primary path: appendSplatFormat in logger.ts stashes the live Error here.
  const preserved = (info as Record<symbol, unknown>)[ERROR_INSTANCE];
  if (preserved instanceof Error) {
    return preserved;
  }

  // Fallback paths for callers that construct a transport outside the
  // default createBackendLogger pipeline (e.g. unit tests, or a future
  // logger that doesn't use appendSplatFormat).
  const splatValue = (info as Record<symbol, unknown>)[SPLAT];
  if (Array.isArray(splatValue)) {
    for (const arg of splatValue) {
      if (arg instanceof Error) {
        return arg;
      }
    }
  }
  if (info.error instanceof Error) {
    return info.error;
  }
  return null;
}

/**
 * Winston transport that forwards `error`-level logs carrying an Error
 * instance to Sentry via `captureException`. Other levels and message-only
 * error logs are ignored.
 *
 * Gated to prod-like environments to mirror the `Sentry.init({ enabled })`
 * gate in `instrument.ts` — keeps dev/test runs from emitting events.
 */
export class SentryWinstonTransport extends TransportStream {
  // Public so callers (and tests) can verify the production gate without
  // mutating process.env or reaching into private state.
  public readonly enabled: boolean;
  private readonly capture?: CaptureExceptionFn;

  constructor(options: SentryWinstonTransportOptions = {}) {
    super({ ...options, level: 'error' });
    this.enabled = isSentryLoggingEnabled(options.nodeEnv);
    this.capture = options.capture;
  }

  log(info: unknown, next: () => void): void {
    setImmediate(() => this.emit('logged', info));

    if (!this.enabled) {
      next();
      return;
    }

    // No level guard here — the parent TransportStream is constructed with
    // `level: 'error'`, so winston's pipeline filters non-error events
    // before this method is called.
    const typedInfo = info as LogInfo;
    const errorInstance = extractError(typedInfo);
    if (!errorInstance) {
      next();
      return;
    }

    // Read `Sentry.captureException` at call time (rather than caching it in
    // the constructor) so test suites can replace it with `vi.spyOn` after the
    // transport has been instantiated by `createBackendLogger`.
    const captureFn = this.capture ?? Sentry.captureException;

    try {
      captureFn(errorInstance, {
        tags: { source: 'winston-logger' },
        extra: {
          // Without the metadata printed behind it. Find the whole line in our own
          // logs, by this message and the instance.
          logMessage: String(typedInfo[LOGGED_MESSAGE] ?? typedInfo.message),
          ...(typeof typedInfo.instanceId === 'string' ? { instanceId: typedInfo.instanceId } : {}),
        },
      });
      // Code that logs an error and throws it on hands it to a later handler.
      markErrorReported(errorInstance);
    } catch {
      // A failure inside the Sentry SDK must never break the logger pipeline.
    }

    next();
  }
}
