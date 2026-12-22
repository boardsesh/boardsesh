import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { decodeGymSnapshot, mergeOwnGyms, type DecodedGymSnapshot, type OwnGym } from '@boardsesh/gym-finder';
import { useAuth } from '../../providers/auth-provider';
import { useMyGyms } from '../graphql/hooks';
import { fetchGymSnapshot, GymSnapshotHttpError } from './fetch-gym-snapshot';
import {
  readStoredGymSnapshot,
  readStoredGymSnapshotEtag,
  readStoredGymSnapshotFetchedAt,
  touchStoredGymSnapshot,
  writeStoredGymSnapshot,
} from './snapshot-store';

export const GYM_SNAPSHOT_QUERY_KEY = ['gymMapSnapshot', 'v1'] as const;
/** The server caches the file for 5 minutes; a phone asks again after 15. */
export const GYM_SNAPSHOT_STALE_MS = 15 * 60_000;

/** The file decoded to a version this client can't read: the map falls back to `searchGyms`. */
export class GymSnapshotUnsupportedError extends Error {
  constructor() {
    super('Gym map snapshot is in a version this app cannot read');
    this.name = 'GymSnapshotUnsupportedError';
  }
}

/** The stored copy, decoded, as the query's first data. Undefined when there is none or it no longer decodes. */
export function storedGymSnapshot(): DecodedGymSnapshot | undefined {
  const stored = readStoredGymSnapshot();
  if (!stored) {
    return undefined;
  }
  const decoded = decodeGymSnapshot(stored.text);
  return decoded.ok ? decoded.snapshot : undefined;
}

/**
 * One revalidation. With a copy in hand it sends the stored ETag, and a 304
 * keeps that copy (same object, so nothing downstream recomputes). Without one
 * it asks plainly, so a 304 can never arrive with nothing to show.
 */
export async function loadGymSnapshot(
  previous: DecodedGymSnapshot | undefined,
  { signal, now = Date.now(), fetchImpl }: { signal?: AbortSignal; now?: number; fetchImpl?: typeof fetch } = {},
): Promise<DecodedGymSnapshot> {
  const etag = previous ? readStoredGymSnapshotEtag() : null;
  const response = await fetchGymSnapshot({ etag, signal, fetchImpl });
  if (response.kind === 'unchanged') {
    if (!previous) {
      throw new GymSnapshotHttpError(304);
    }
    touchStoredGymSnapshot(now);
    return previous;
  }
  const decoded = decodeGymSnapshot(response.text);
  if (!decoded.ok) {
    throw new GymSnapshotUnsupportedError();
  }
  writeStoredGymSnapshot({ text: response.text, etag: response.etag, fetchedAt: now });
  return decoded.snapshot;
}

/** A 404 (a backend from before the file) or an unreadable version won't fix itself on a retry. */
export function isPermanentSnapshotError(error: unknown): boolean {
  return (
    error instanceof GymSnapshotUnsupportedError || (error instanceof GymSnapshotHttpError && error.status === 404)
  );
}

export type GymSnapshotState = {
  /** Every listed gym, with your own gyms merged in; null until a copy exists. */
  snapshot: DecodedGymSnapshot | null;
  /** `failed`: no copy and the last try failed, so the map reads `searchGyms` instead. */
  status: 'pending' | 'ready' | 'failed';
  /** No connection and no copy yet: React Query is waiting for one. */
  waitingForNetwork: boolean;
  isRefreshing: boolean;
  /** A copy is showing but the last refresh failed. */
  refreshFailed: boolean;
  /** When the copy showing was last confirmed current, ms since the epoch; 0 without one. */
  updatedAt: number;
  /** Your own gyms (signed in), for the `searchGyms` fallback to merge as the snapshot does. */
  ownGyms: readonly OwnGym[] | undefined;
  retry: () => void;
};

function statusOf(hasCopy: boolean, failed: boolean): GymSnapshotState['status'] {
  if (hasCopy) {
    return 'ready';
  }
  return failed ? 'failed' : 'pending';
}

/**
 * Every listed gym for the map, from the cached snapshot file (epic #8961).
 * Opens at once from the stored copy, revalidates with its ETag after 15
 * minutes, and keeps showing the copy when a refresh fails. Your own gyms are
 * merged over it, so a gym you just listed or edited shows before the next
 * file build picks it up.
 */
export function useGymSnapshot(): GymSnapshotState {
  const { isAuthenticated } = useAuth();
  const query = useQuery({
    queryKey: GYM_SNAPSHOT_QUERY_KEY,
    queryFn: ({ signal, client, queryKey }) =>
      loadGymSnapshot(client.getQueryData<DecodedGymSnapshot>(queryKey), { signal }),
    initialData: storedGymSnapshot,
    initialDataUpdatedAt: readStoredGymSnapshotFetchedAt,
    staleTime: GYM_SNAPSHOT_STALE_MS,
    gcTime: 30 * 60_000,
    // Thousands of rows: deep-comparing a fresh file with the last one costs
    // more than it saves. A new file is a new object; a 304 returns the old one.
    structuralSharing: false,
    retry: (failureCount, error) => !isPermanentSnapshotError(error) && failureCount < 2,
  });
  const myGyms = useMyGyms({ enabled: isAuthenticated });
  const ownGyms = isAuthenticated ? myGyms.data?.gyms : undefined;
  const raw = query.data;
  const snapshot = useMemo(() => (raw && ownGyms ? mergeOwnGyms(raw, ownGyms) : (raw ?? null)), [raw, ownGyms]);
  const { refetch } = query;
  return useMemo(
    () => ({
      snapshot,
      status: statusOf(snapshot !== null, query.isError),
      waitingForNetwork: !snapshot && query.fetchStatus === 'paused',
      isRefreshing: snapshot !== null && query.isFetching,
      refreshFailed: snapshot !== null && query.isRefetchError,
      updatedAt: snapshot ? query.dataUpdatedAt : 0,
      ownGyms,
      retry: () => void refetch(),
    }),
    [
      snapshot,
      query.isError,
      query.fetchStatus,
      query.isFetching,
      query.isRefetchError,
      query.dataUpdatedAt,
      ownGyms,
      refetch,
    ],
  );
}
