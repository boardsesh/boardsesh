import 'server-only';
import { headers } from 'next/headers';
import { BOARD_LOOKUP_HEADER } from '@boardsesh/shared-schema/board-lookup';
import { webLogger } from './observability/logger';
import { RAILWAY_REQUEST_ID_HEADER } from './observability/sentry-tracing';
import { isDeadlineError } from './ssr-fetch-deadline';
import { boardLookupSignal } from './board-lookup-deadline';

export async function boardLookupDeadline(slug: string): Promise<AbortSignal> {
  return boardLookupSignal(await headers(), slug);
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
