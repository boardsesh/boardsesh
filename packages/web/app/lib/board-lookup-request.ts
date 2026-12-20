import 'server-only';
import { headers } from 'next/headers';
import { BOARD_LOOKUP_HEADER } from '@boardsesh/shared-schema/board-lookup';
import { webLogger } from './observability/logger';
import { RAILWAY_REQUEST_ID_HEADER } from './observability/sentry-tracing';
import { isDeadlineError, SSR_BACKEND_FETCH_TIMEOUT_MS } from './ssr-fetch-deadline';

// Next can render metadata again after a page failure, in a new React cache
// scope but with the same request headers. Share only time, never access or
// results. A fresh request (including Try again) gets a fresh deadline.
const deadlines = new WeakMap<Headers, Map<string, AbortSignal>>();

function createBoardDeadline(): AbortSignal {
  // Node 22's AbortSignal.timeout finalizer holds the timer, which inherits
  // Next's request store. The store keeps the headers alive, and this map
  // then keeps the signal alive, so the finalizer can never release the timer.
  // A plain timer releases that context on expiry even for a cached signal.
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  }, SSR_BACKEND_FETCH_TIMEOUT_MS);
  timer.unref();
  return controller.signal;
}

export async function boardLookupDeadline(slug: string): Promise<AbortSignal> {
  const incoming = await headers();
  let boards = deadlines.get(incoming);
  if (!boards) {
    boards = new Map();
    deadlines.set(incoming, boards);
  }
  let signal = boards.get(slug);
  if (!signal) {
    signal = createBoardDeadline();
    boards.set(slug, signal);
  }
  // A second render can otherwise start credential admission on the same
  // stalled backend. Check again before dispatch if admission used the budget.
  signal.throwIfAborted();
  return signal;
}

/** Keep the edge request id local. Only a fresh opaque attempt id goes upstream. */
async function logLookup(lookupId: string, durationMs: number, outcome: string) {
  try {
    const requestId = (await headers()).get(RAILWAY_REQUEST_ID_HEADER);
    webLogger.warn('[boardBySlug] web lookup', {
      lookupId,
      requestId: requestId && /^[A-Za-z0-9_-]{1,64}$/.test(requestId) ? requestId : undefined,
      durationMs,
      outcome,
    });
  } catch {
    // Neither absent Next request context nor logging may mask the original failure.
  }
}

export async function runBoardLookup<Result>(
  signal: AbortSignal,
  requestHeaders: Record<string, string>,
  read: () => Promise<Result>,
): Promise<Result> {
  signal.throwIfAborted();
  const lookupId = crypto.randomUUID();
  requestHeaders[BOARD_LOOKUP_HEADER] = lookupId;
  const startedAt = performance.now();
  let outcome = 'ok';
  try {
    return await read();
  } catch (error) {
    outcome = isDeadlineError(error) ? 'timeout' : 'failed';
    throw error;
  } finally {
    const durationMs = Math.round(performance.now() - startedAt);
    if (outcome !== 'ok' || durationMs >= 1000) {
      await logLookup(lookupId, durationMs, outcome);
    }
  }
}
