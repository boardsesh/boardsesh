import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DecodedGymSnapshot, GymModelContext, GymRowModel } from '@boardsesh/gym-finder';
import { useGymFinderGyms } from '../../lib/graphql/hooks/gym-finder';
import { allListingsResult } from '../../lib/gym-map/all-listings';

const NO_ROWS: readonly GymRowModel[] = [];

export type AllListingsStatus = 'off' | 'loading' | 'error' | 'ready';

/**
 * "Search all listings" from the no-match state: the server's text search for
 * the typed name, on the cheap finder document, its answers in the panel in
 * place of the area's gyms (all-listings.ts). Typing something else, a pick or
 * ✕ leaves it.
 */
export function useAllListings({
  query,
  snapshot,
  context,
  openGymPage,
}: {
  /** The typed search; empty once a pick stands in the field. */
  query: string;
  snapshot: DecodedGymSnapshot | null;
  context: GymModelContext;
  openGymPage: (gymUuid: string) => void;
}) {
  const [asked, setAsked] = useState<string | null>(null);
  // The listings answer the search they were asked for: another search leaves them.
  if (asked !== null && asked !== query) {
    setAsked(null);
  }
  const active = asked === query ? asked : null;
  const read = useGymFinderGyms(null, { name: active ?? undefined });
  const answered = active !== null && read.data !== undefined && !read.isPlaceholderData;
  const result = useMemo(
    () => (answered && read.data ? allListingsResult(read.data, snapshot, context) : null),
    [answered, read.data, snapshot, context],
  );
  let status: AllListingsStatus = 'off';
  if (active !== null && result) {
    status = 'ready';
  } else if (active !== null) {
    status = read.isError ? 'error' : 'loading';
  }
  // `open` reads the text at the tap, so the state line's buttons stay put while typing.
  const latestQuery = useRef(query);
  useEffect(() => {
    latestQuery.current = query;
  }, [query]);
  const open = useCallback(() => setAsked(latestQuery.current || null), []);
  const close = useCallback(() => setAsked(null), []);
  const openRow = useCallback(
    (key: string) => {
      const uuid = result?.uuidByKey.get(key);
      if (uuid) {
        openGymPage(uuid);
      }
    },
    [result, openGymPage],
  );
  const { refetch } = read;
  const retry = useCallback(() => void refetch(), [refetch]);
  const rows = result?.rows ?? NO_ROWS;
  const total = result?.total ?? null;
  return useMemo(
    () => ({ status, query: active, rows, total, open, close, openRow, retry }),
    [status, active, rows, total, open, close, openRow, retry],
  );
}

export type AllListingsModel = ReturnType<typeof useAllListings>;
