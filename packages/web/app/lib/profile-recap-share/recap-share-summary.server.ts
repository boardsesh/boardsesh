import 'server-only';
import { cache } from 'react';
import { getBackendHttpUrl } from '@/app/lib/backend-url';
import { webClientIdentityHeaders } from '@/app/lib/client-identity';
import { SSR_AUTHENTICATED_FETCH_TIMEOUT_MS } from '@/app/lib/ssr-fetch-deadline';
import { recapBackendParams, type RecapShareRequest } from './recap-share-params';

/** What the backend's `/og/profile-recap/summary` answers for a month it will draw. */
export type RecapShareSummary = {
  displayName: string | null;
  month: string;
  sends: number;
  climbingDays: number;
  soFar: boolean;
  profilePublic: boolean;
};

/** Thrown for any answer but the card's 200 or its 404, so an outage is never served as "not found". */
export class RecapShareSummaryUnavailableError extends Error {
  constructor(readonly status: number | null) {
    super(`Recap share summary unavailable${status === null ? '' : ` (${status})`}`);
    this.name = 'RecapShareSummaryUnavailableError';
  }
}

function isRecapShareSummary(value: unknown): value is RecapShareSummary {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.displayName === null || typeof candidate.displayName === 'string') &&
    typeof candidate.month === 'string' &&
    typeof candidate.sends === 'number' &&
    typeof candidate.climbingDays === 'number' &&
    typeof candidate.soFar === 'boolean' &&
    typeof candidate.profilePublic === 'boolean'
  );
}

/**
 * One fetch per request, shared by `generateMetadata` and the page: React's
 * `cache` keys on the query string, which holds only checked values.
 *
 * Plain `fetch` and no log line on any path: the URL carries the owner's
 * signature on a signed link, and a graphql-request or logged error would copy
 * it out. Never cached by Next either (`no-store`): the answer has to change
 * the moment a profile turns private.
 */
const fetchRecapShareSummary = cache(async (query: string): Promise<RecapShareSummary | null> => {
  const origin = getBackendHttpUrl();
  if (!origin) {
    throw new RecapShareSummaryUnavailableError(null);
  }
  let response: Response;
  try {
    response = await fetch(`${origin}/og/profile-recap/summary?${query}`, {
      headers: webClientIdentityHeaders(),
      signal: AbortSignal.timeout(SSR_AUTHENTICATED_FETCH_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    // A new error, never the fetch's own: undici's message and cause can carry the URL.
    throw new RecapShareSummaryUnavailableError(null);
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new RecapShareSummaryUnavailableError(response.status);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!isRecapShareSummary(body)) {
    throw new RecapShareSummaryUnavailableError(response.status);
  }
  return body;
});

/**
 * The words the share page prints for one month, or null for the backend's one
 * 404: private without the owner's signature, expired, altered, blocked,
 * deleted, unknown, or a month with nothing to show. Throws
 * `RecapShareSummaryUnavailableError` for a rate limit, a timeout or a 5xx.
 */
export function loadRecapShareSummary(request: RecapShareRequest): Promise<RecapShareSummary | null> {
  return fetchRecapShareSummary(new URLSearchParams(recapBackendParams(request)).toString());
}
