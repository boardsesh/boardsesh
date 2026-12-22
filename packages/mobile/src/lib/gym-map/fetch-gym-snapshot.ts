import { GYM_SNAPSHOT_PATH } from '@boardsesh/gym-finder';
import { BACKEND_URL } from '../env';

export const GYM_SNAPSHOT_URL = `${BACKEND_URL}${GYM_SNAPSHOT_PATH}`;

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

/**
 * One request for the snapshot, revalidating against `etag` when there is a
 * stored copy. A 304 says the stored copy is current. The platform's HTTP
 * stack asks for gzip and inflates it (about 120 KB on the wire for 3,000 gyms).
 */
export async function fetchGymSnapshot({
  etag,
  signal,
  url = GYM_SNAPSHOT_URL,
  fetchImpl = fetch,
}: {
  etag: string | null;
  signal?: AbortSignal;
  url?: string;
  fetchImpl?: typeof fetch;
}): Promise<GymSnapshotResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (etag) {
    headers['If-None-Match'] = etag;
  }
  const response = await fetchImpl(url, { headers, signal });
  if (response.status === 304) {
    return { kind: 'unchanged' };
  }
  if (!response.ok) {
    throw new GymSnapshotHttpError(response.status);
  }
  return { kind: 'changed', text: await response.text(), etag: response.headers.get('etag') };
}
