import { GraphQLTransportClosedError, isTransientTransportClose } from '@boardsesh/graphql-client';
import { isBleWriteTimeoutError } from '@boardsesh/ble-protocol/connection-error';
import { getErrorStatus, isNetworkError as isSharedNetworkError } from '@boardsesh/offline-sync/error-classification';
import { isDeadDatabaseHandleError, SchemaNewerThanAppError } from '@boardsesh/offline-sync';
import { addBreadcrumbToSentry, captureToSentry, type ErrorReportContext } from './sentry';
import { isBackendUnavailableError } from './connectivity/backend-unavailable-error';
import { noteDatabaseHandleFailure } from '../db/dead-handle';
import { SCHEMA_NEWER_REPORT_KIND } from '../db/schema-downgrade';
import { captureToObserve } from './observe-runtime';
import { noteReported } from './sentry-before-send';
import {
  isExpectedAuthError,
  isExpectedBetaValidationError,
  readGraphqlRateLimit,
  isGraphqlValidationFailedError,
  readDuplicateBoardError,
  readGraphqlValidationFailedMessage,
} from './graphql/extract-error-message';
import { renamedWords, requestFingerprint, valueWithoutRequest, withoutRequest } from './graphql/without-request';

/** The mutations in `@boardsesh/graphql/operations/climb-video-watches`, by the names in their documents. */
const WATCH_MUTATIONS = ['SaveClimbVideoWatches', 'SetVideoWatchHistory', 'ClearClimbVideoWatches'];

// Re-exported so the public reporting surface (`{ ErrorReportContext }` from
// './error-reporting') is unchanged; the type itself lives in './sentry' to keep
// the dependency one-directional.
export type { ErrorReportContext };

/**
 * A request of graphql-request that fails carries all it sent, in its message too: here every video this
 * climber just watched, or that they wanted it forgotten. None of that goes to error tracking.
 */
function tellsWhatTheyWatched(error: unknown): boolean {
  const { cause } = (error ?? {}) as { cause?: unknown };
  return [error, cause].some((each) => {
    const { message, request } = (each ?? {}) as { message?: unknown; request?: { query?: unknown } };
    return [each, message, request?.query].some(
      (text) => typeof text === 'string' && WATCH_MUTATIONS.some((name) => text.includes(name)),
    );
  });
}

/**
 * Report an error to Sentry if it is active, and to xprem's Observe. No-op for
 * either destination that is inactive. The optional context lets callers attach
 * triage data such as source, board path, or HTTP status.
 *
 * Neither hears about a failed send of what a climber watched, nor about a failed switch or Clear of it, whoever
 * reports it.
 *
 * Both destinations hang off this one funnel deliberately. Everything the
 * filters in `reportHandledError` already dropped (cancellations, expected auth
 * and validation rejections, network/transport failures) stays dropped for both, so the two can never
 * disagree about what counted as an error. Observe takes no context — it records
 * the error against the OTA update id that produced it, which is the question
 * Sentry cannot answer; Sentry keeps the triage detail.
 *
 * Neither gets the request of a failed request. A call site passes its error as
 * it caught it, and what leaves here says which operation failed and with which
 * code or status (`./graphql/without-request`). Those group by operation and code.
 */
export function reportError(error: unknown, context?: ErrorReportContext): void {
  if (tellsWhatTheyWatched(error)) {
    return;
  }
  // A call this bundle refused on a database a newer bundle migrated
  // (db/refused-database). The init chain reports that state once, under the kind
  // below; every later refusal is the same fact again, from whichever screen
  // asked, so only the chain's own report goes through.
  if (error instanceof SchemaNewerThanAppError && context?.tags?.kind !== SCHEMA_NEWER_REPORT_KIND) {
    return;
  }
  // Detection for #5410 hangs off this funnel because it is the one thing every
  // SQLite consumer already reaches: react-query reads and mutations, the sync
  // cycle, tick writes, and the init chain. Hooking `captureToSentry` instead would
  // no-op without a DSN, which would make the whole recovery path untestable in
  // development. Never throws, so it cannot turn a handled error into a crash.
  noteDatabaseHandleFailure(error, 'report');
  // Last, because everything above and every filter in `reportHandledError` reads what the server answered.
  const sent = withoutRequest(error);
  const requestGroup = requestFingerprint(sent);
  if (requestGroup) {
    // A request fails deep in the client, on a stack with none of our screens in it. Who reported it is on this one.
    Error.captureStackTrace?.(sent as Error, reportError);
  }
  const about = valueWithoutRequest(context, renamedWords(error, sent));
  // A caller's own fingerprint is a constant, or the words about a schema that are safe to keep. It stays as it is.
  const fingerprint = context?.fingerprint ?? requestGroup;
  captureToSentry(sent, fingerprint ? { ...about, fingerprint } : about);
  if (sent !== error) {
    noteReported(error);
  }
  captureToObserve(sent);
}

/**
 * Leave a breadcrumb on the trail Sentry attaches to the next reported error.
 * No-op when Sentry is inactive, the same guard `reportError` gets through
 * `captureToSentry`.
 *
 * Use it for a repeating failure whose REPORT is rate-limited: the once-per-kind
 * guard on `reportError` is what stops a storm, and it also throws away every
 * occurrence after the first. A breadcrumb costs nothing, is bounded by Sentry's
 * own ring buffer, and keeps the sequence readable on whatever does get
 * reported. Keep the message low-cardinality and free of filenames — it is read
 * as a trail, not grouped on.
 */
export function addErrorBreadcrumb(breadcrumb: {
  category: string;
  message: string;
  level?: 'fatal' | 'error' | 'warning' | 'info' | 'debug';
  data?: Record<string, unknown>;
}): void {
  addBreadcrumbToSentry(breadcrumb);
}

/**
 * A request the user (or an unmounting screen) cancelled. Not a failure — the
 * app did exactly what was asked — so it must never reach error tracking.
 * Covers our own AbortController signals, TanStack Query's CancelledError, and
 * the `superseded` refusal of a request whose account or view has changed (a
 * sign-in or sign-out while it was in flight). The other consumer refusals
 * (`denied`, `conflict`, `unavailable`) are real failures and still report.
 */
function isCancellation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { name, status } = error as { name?: unknown; status?: unknown };
  return (
    name === 'AbortError' ||
    name === 'CancelledError' ||
    (name === 'BrowserBackendConsumerError' && status === 'superseded')
  );
}

/**
 * An offline / transport failure (no server response). Expected on flaky mobile
 * networks — dropped entirely rather than reported, and left as a breadcrumb
 * instead (see the call site in `reportHandledError`). Three shapes:
 *   - graphql-request wraps a fetch failure in a ClientError that carries no HTTP
 *     `response.status` (a `response` present but with a non-numeric status);
 *   - our GraphQL client throws a typed `GraphQLEmptyResponseError` (see
 *     `./graphql/client.ts`) when a nominally-2xx response body arrives empty or
 *     truncated; the shared classifier treats its stable name as transport-shaped;
 *   - every other transport rejection — RN's `TypeError: Network request failed`,
 *     the WinterCG `Error: "fetch failed: <cause>"` wrapper (graphql-ws HTTP),
 *     Android `UnknownHostException`, and bare iOS NSURLError descriptions — is
 *     classified by the shared status-aware network predicate. A resolved
 *     HTTP/GraphQL status beats the best-effort English prose fallback, keeping
 *     telemetry in step with the offline drainer.
 */
function isNetworkError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const response = (error as { response?: unknown }).response;
  // Preserve statusless ClientError as a transport signal while allowing a
  // status nested in response.errors[].extensions to win over message prose.
  if (response !== undefined && getErrorStatus(error) === null) {
    return true;
  }
  // A subscription that ran out of reconnect attempts: the socket is gone, which is
  // a connectivity fact like the fetch failures above.
  if (isTransientTransportClose(error)) {
    return true;
  }
  return isSharedNetworkError(error);
}

// Board-account credential codes the app already surfaces as UX — the integrations
// screen maps each to a localized toast ("That username or password didn't work.",
// plus the account-already-linked / rate-limited copy) and the climber resolves it
// by retyping or backing off. They carry no engineering signal, so error tracking
// drops them, mirroring `isExpectedAuthError`. `not_allowed` / `unauthorized` /
// `request_failed` are deliberately excluded: a 403, a bare 401, or a non-OK
// response can be a real fault worth seeing.
const EXPECTED_BOARD_ACCOUNT_CODES = new Set(['invalid_credentials', 'account_already_linked', 'rate_limited']);

/**
 * An *expected* board-account link rejection (`BoardAccountError`). Matched
 * structurally by name + code rather than by importing `BoardAccountError`, which
 * would create a cycle: error-reporting → aurora-credentials → auth-interceptor →
 * error-reporting.
 */
function isExpectedBoardAccountError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  if ((error as { name?: unknown }).name !== 'BoardAccountError') {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && EXPECTED_BOARD_ACCOUNT_CODES.has(code);
}

/**
 * `createBoard`'s BOARD_DUPLICATE_CONFIG refusal, which is a routing decision
 * rather than a fault: the rejection names the board that already exists, and
 * every caller either offers it to the user (the create screen's prompt) or
 * adopts it outright (a deep link resolving a board someone made on another
 * device). Nothing is lost and nobody needs paging, so it must not reach error
 * tracking — but it arrives through `MutationCache.onError`, which reports every
 * mutation rejection, so the drop has to happen here.
 */
function isExpectedDuplicateBoardError(error: unknown): boolean {
  return readDuplicateBoardError(error) !== null;
}

// A mixed response can include a real resolver failure alongside throttling.
// Only suppress a response whose listed errors all describe discovery throttles.
function hasOnlyDiscoveryRateLimits(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const record = error as { response?: { errors?: unknown }; graphqlErrors?: unknown };
  const listedErrors = [
    ...(Array.isArray(record.response?.errors) ? record.response.errors : []),
    ...(Array.isArray(record.graphqlErrors) ? record.graphqlErrors : []),
  ];
  return listedErrors.every(
    (graphqlError: unknown) => readGraphqlRateLimit(graphqlError)?.operation === 'searchBoards',
  );
}

const breadcrumbedDiscoveryThrottles = new WeakSet<object>();

/**
 * Report a *handled* error — one the app caught and surfaced as UX (a toast,
 * inline message, or degraded state) rather than letting crash. Applies the
 * noise policy so error tracking stays signal-rich:
 *   - cancellations are dropped entirely,
 *   - backend-unavailable short-circuits are dropped entirely (#4862),
 *   - calls refused because the offline database belongs to a newer bundle are
 *     dropped entirely, by `reportError` itself — the init chain reports that
 *     state once,
 *   - a failed send of what a climber watched is dropped entirely, also by `reportError`,
 *   - expected auth-required GraphQL failures are dropped entirely,
 *   - expected beta-attach validation rejections are dropped entirely,
 *   - expected board-account credential rejections (wrong password, already
 *     linked, rate-limited) are dropped entirely — already surfaced as a toast,
 *   - duplicate-board create refusals are dropped entirely — the rejection names
 *     the existing board and the caller uses it,
 *   - GraphQL validation failures (GRAPHQL_VALIDATION_FAILED: this bundle asked
 *     for a field the backend does not have) are downgraded to `warning`, tagged
 *     `schema_mismatch`, and fingerprinted by message so each mismatch is its
 *     own Sentry issue instead of one catch-all on the client frame (#5370),
 *   - board discovery throttling leaves one sanitized breadcrumb per rejection;
 *   - other GraphQL rate-limit rejections (RATE_LIMITED) are downgraded to `warning`
 *     and tagged `rate_limited` — expected backpressure from typing/panning
 *     discovery searches too fast, not a bug (#3285),
 *   - offline/network failures are dropped entirely and left as a breadcrumb
 *     (`category: 'network'`) — the connectivity store already emits one
 *     `Backend Reachability Changed` event per outage episode, so a Sentry
 *     event per failed query adds nothing but quota (BOARDSESH-99, 6k
 *     events/12d),
 *   - a subscription socket lost for good with a connection-loss close code
 *     (`isTransientTransportClose`) is dropped entirely and left as a `network`
 *     breadcrumb, like the fetch failures above,
 *   - any other transport close (fatal code, or 4403 after auth refresh failed) is
 *     downgraded to `warning`, tagged `ws_close_code`, and fingerprinted per code,
 *   - BLE write-resume timeouts are downgraded to `warning` and tagged
 *     `ble_write_timeout` (the native layer auto-recovers them by cycling the
 *     connection — #3181 — so they're transient, not hard failures),
 *   - everything else reports at the caller's level (default `error`).
 * Use this from React Query caches, GraphQL-WS, and catch blocks; use the raw
 * `reportError` only when the caller already owns the severity decision.
 */
export function reportHandledError(error: unknown, context?: ErrorReportContext): void {
  if (isCancellation(error)) {
    return;
  }
  // A synthetic LOCAL decision, not a failure: the GraphQL client refused to
  // send because the app already knows the backend is unreachable (or the
  // climber turned offline mode on). Nothing was attempted, so there is nothing
  // to diagnose — and it is fired once PER QUERY, so a single outage would file
  // a Sentry issue per screen. The connectivity store emits one
  // `Backend Reachability Changed` event for the whole episode instead, and
  // leaves a Sentry breadcrumb on the way, which is the signal we actually want.
  if (isBackendUnavailableError(error)) {
    return;
  }
  if (isExpectedAuthError(error)) {
    return;
  }
  if (isExpectedBetaValidationError(error)) {
    return;
  }
  if (isExpectedBoardAccountError(error)) {
    return;
  }
  if (isExpectedDuplicateBoardError(error)) {
    return;
  }
  if (isGraphqlValidationFailedError(error)) {
    // Every GraphQL request throws from the same client frame, so Sentry's
    // stack grouping lumps each schema mismatch into one catch-all issue. The
    // fingerprint gives each mismatch its own issue. The OTA channel that
    // shipped the query is already a global scope tag (setOtaSentryTags).
    reportError(error, {
      ...context,
      level: 'warning',
      tags: { ...context?.tags, schema_mismatch: true },
      fingerprint: ['graphql-validation-failed', readGraphqlValidationFailedMessage(error)],
    });
    return;
  }
  const rateLimit = readGraphqlRateLimit(error);
  if (rateLimit?.operation === 'searchBoards' && hasOnlyDiscoveryRateLimits(error)) {
    if (typeof error === 'object' && error !== null && !breadcrumbedDiscoveryThrottles.has(error)) {
      breadcrumbedDiscoveryThrottles.add(error);
      addErrorBreadcrumb({
        category: 'graphql',
        message: 'board discovery throttled',
        level: 'info',
        data: {
          operation: rateLimit.operation,
          retryAfterSeconds: rateLimit.retryAfterSeconds,
          source: typeof context?.tags?.source === 'string' ? context.tags.source : null,
        },
      });
    }
    return;
  }
  if (rateLimit) {
    reportError(error, {
      ...context,
      level: 'warning',
      tags: { ...context?.tags, rate_limited: true },
    });
    return;
  }
  if (isNetworkError(error)) {
    // Dropped rather than downgraded: the connectivity store already emits one
    // `Backend Reachability Changed` event per outage episode and leaves its own
    // breadcrumb on the way, which is the signal we actually want (same
    // rationale as `isBackendUnavailableError` above). A per-query network
    // failure on a flaky mobile connection is expected, repeats constantly, and
    // reporting it at any Sentry level still bills an event — BOARDSESH-99 cost
    // 6k of them in 12 days for no diagnostic gain. Leave a cheap breadcrumb
    // instead, bounded by Sentry's own ring buffer, so the sequence still reads
    // on whatever else does get reported.
    addErrorBreadcrumb({
      category: 'network',
      message: 'transport failure',
      level: 'warning',
      ...(context?.tags?.source !== undefined ? { data: { source: context.tags.source } } : {}),
    });
    return;
  }
  // A close with a fatal code (server error, auth, protocol). Kept at warning and
  // fingerprinted by code so each one is its own issue and keeps the code.
  if (error instanceof GraphQLTransportClosedError) {
    reportError(error, {
      ...context,
      level: 'warning',
      tags: { ...context?.tags, ws_close_code: error.code },
      fingerprint: ['ws-transport-closed', String(error.code)],
    });
    return;
  }
  // Tagged rather than given its own report, so BOARDSESH-G1 and its siblings stay
  // ONE aggregate — which is what lets a before/after comparison work — while still
  // being sliceable by `dead_handle:true`. Kept at the caller's level: a dead handle
  // really is broken until the re-open lands, unlike the transient cases above.
  if (isDeadDatabaseHandleError(error)) {
    reportError(error, {
      level: 'error',
      ...context,
      tags: { ...context?.tags, dead_handle: true },
    });
    return;
  }
  if (isBleWriteTimeoutError(error)) {
    reportError(error, {
      ...context,
      level: 'warning',
      tags: { ...context?.tags, ble_write_timeout: true },
    });
    return;
  }
  reportError(error, { level: 'error', ...context });
}
