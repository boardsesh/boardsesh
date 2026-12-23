import { GYM_SNAPSHOT_PATH } from '@boardsesh/gym-finder';
import { combineAbortSignals } from '../abort-timeout';
import { BACKEND_URL } from '../env';

export const GYM_SNAPSHOT_URL = `${BACKEND_URL}${GYM_SNAPSHOT_PATH}`;

/** A request that hangs this long fails, and the map shows its error state rather than an empty one. */
export const GYM_SNAPSHOT_TIMEOUT_MS = 20_000;

export type GymSnapshotResponse = { kind: 'changed'; text: string; etag: string | null } | { kind: 'unchanged' };

/** Any answer but 200 or 304: a backend from before the snapshot (404), a 429, a 503. */
export class GymSnapshotHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Gym map snapshot request failed with ${status}`);
    this.name = 'GymSnapshotHttpError';
    this.status = status;
  }
}

/** No answer (headers and body) within `GYM_SNAPSHOT_TIMEOUT_MS`. */
export class GymSnapshotTimeoutError extends Error {
  constructor(ms: number) {
    super(`Gym map snapshot request took longer than ${ms} ms`);
    this.name = 'GymSnapshotTimeoutError';
  }
}

/**
 * One request for the snapshot, revalidating against `etag` when there is a
 * stored copy. A 304 says the stored copy is current. The platform's HTTP
 * stack asks for gzip and inflates it. Headers and body must arrive within
 * `timeoutMs`; a cancel from the caller's `signal` stays a cancel.
 */
export async function fetchGymSnapshot({
  etag,
  signal,
  url = GYM_SNAPSHOT_URL,
  fetchImpl = fetch,
  timeoutMs = GYM_SNAPSHOT_TIMEOUT_MS,
}: {
  etag: string | null;
  signal?: AbortSignal;
  url?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GymSnapshotResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (etag) {
    headers['If-None-Match'] = etag;
  }
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { headers, signal: combineAbortSignals(signal, timeout.signal) });
    if (response.status === 304) {
      return { kind: 'unchanged' };
    }
    if (!response.ok) {
      throw new GymSnapshotHttpError(response.status);
    }
    return { kind: 'changed', text: await response.text(), etag: response.headers.get('etag') };
  } catch (error) {
    if (timeout.signal.aborted && !signal?.aborted) {
      throw new GymSnapshotTimeoutError(timeoutMs);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
