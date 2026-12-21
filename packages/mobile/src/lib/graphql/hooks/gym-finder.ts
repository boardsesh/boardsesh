// The gym finder's reads, on the cheap directory document (SEARCH_GYMS_FINDER).
//
// Its own module, not the `hooks` barrel: the barrel is over the file-length cap
// and can't grow. The finder imports from here directly.

import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import type { BoardName } from '@boardsesh/shared-schema';
import {
  SEARCH_GYMS_FINDER,
  type SearchGymsFinderQueryResponse,
  type SearchGymsFinderQueryVariables,
} from '@boardsesh/graphql/operations';
import { PLACE_SEARCH_DEBOUNCE_MS } from '@boardsesh/gym-filters';
import { getHttpClient } from '../client';

/** The backend's page cap for `searchGyms`. */
export const GYM_FINDER_PAGE_SIZE = 50;
/** Radius of the proximity read around the map centre. */
export const GYM_FINDER_RADIUS_KM = 50;
/** Server name matches merged into the suggestions while typing. */
const NAME_MATCH_LIMIT = 10;
/** A name lookup needs this many characters, so one letter doesn't fetch half the directory. */
export const NAME_MATCH_MIN_LENGTH = 2;

/**
 * Every read that lists gyms by place or name: the finder's rows and pins, its
 * name matches, and `nearbyGyms`, which the add-a-board gym step still reads.
 */
const FINDER_GYMS_KEY = 'gymFinderGyms';
const FINDER_NAME_MATCHES_KEY = 'gymFinderNameMatches';
const GYM_LIST_QUERY_PREFIXES = [FINDER_GYMS_KEY, FINDER_NAME_MATCHES_KEY, 'nearbyGyms'] as const;

/**
 * Refetch every gym list after a write that changes what one shows: a gym's
 * name, address, pin or listing, or which boards it has. Without this the
 * finder keeps the old rows, pins and suggestions for up to five minutes.
 */
export function invalidateGymFinderQueries(queryClient: QueryClient): void {
  for (const prefix of GYM_LIST_QUERY_PREFIXES) {
    void queryClient.invalidateQueries({ queryKey: [prefix] });
  }
}

export type GymFinderGymsFilter = {
  name?: string;
  boardTypes?: BoardName[];
  layoutIds?: number[];
  sizeIds?: number[];
  multiBoardTypeOnly?: boolean;
};

const nonEmpty = <Item>(items: Item[] | undefined): Item[] | undefined =>
  items && items.length > 0 ? items : undefined;

function requestFinderGyms(variables: SearchGymsFinderQueryVariables, signal: AbortSignal) {
  return getHttpClient().request<SearchGymsFinderQueryResponse>({ document: SEARCH_GYMS_FINDER, variables, signal });
}

/**
 * Gyms within 50 km of the map centre, closest first, or a gym-name search
 * anywhere when there is no centre. Keeps the last page on screen while a pan
 * refetches, so pins and rows don't blank.
 */
export function useGymFinderGyms(coords: { latitude: number; longitude: number } | null, filter: GymFinderGymsFilter) {
  const name = filter.name?.trim() || undefined;
  const input = {
    latitude: coords?.latitude,
    longitude: coords?.longitude,
    radiusKm: GYM_FINDER_RADIUS_KM,
    limit: GYM_FINDER_PAGE_SIZE,
    query: name,
    boardTypes: nonEmpty(filter.boardTypes),
    layoutIds: nonEmpty(filter.layoutIds),
    sizeIds: nonEmpty(filter.sizeIds),
    multiBoardTypeOnly: filter.multiBoardTypeOnly ? true : undefined,
  };
  return useQuery({
    queryKey: [FINDER_GYMS_KEY, input],
    queryFn: ({ signal }) => requestFinderGyms({ input }, signal),
    select: (data) => data.searchGyms,
    // Without a centre a name still searches: `searchGyms` falls back to a
    // text lookup, so a climber who declined location can find a gym.
    enabled: coords !== null || name !== undefined,
    placeholderData: keepPreviousData,
  });
}

/** The text once it has been still for the place-search debounce. */
function useSettledText(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), PLACE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

/**
 * Gyms anywhere whose name or address matches the typed text, for the search
 * suggestions. Debounced like the town lookups; off while `enabled` is false
 * (a town or gym is already picked) or the text is shorter than two characters.
 */
export function useGymFinderNameMatches(text: string, enabled: boolean) {
  const query = useSettledText(text.trim());
  const active = enabled && query.length >= NAME_MATCH_MIN_LENGTH;
  return useQuery({
    queryKey: [FINDER_NAME_MATCHES_KEY, query],
    queryFn: ({ signal }) => requestFinderGyms({ input: { query, limit: NAME_MATCH_LIMIT } }, signal),
    select: (data) => data.searchGyms.gyms,
    enabled: active,
    staleTime: 5 * 60 * 1000,
  });
}
