'use client';

import { useEffect, useState } from 'react';
import { SEARCH_PLACES, type SearchPlacesQueryResponse } from '@boardsesh/graphql/operations';
import { isPlaceSearchQuery, PLACE_SEARCH_DEBOUNCE_MS } from '@boardsesh/gym-filters';
import type { PlacesStatus } from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

type PlaceSearch = { query: string; places: PlaceSuggestion[]; status: PlacesStatus };

const IDLE: PlaceSearch = { query: '', places: [], status: 'idle' };

/**
 * Towns for the finder's search, debounced like the directory's place search.
 * The answer is keyed by the query it was for, so a late answer for "Shef"
 * never stands in for "Sheffield". `attempt` re-sends after an error.
 */
export function usePlaceSearch(query: string, online: boolean, attempt = 0): Omit<PlaceSearch, 'query'> {
  const trimmed = query.trim();
  const [result, setResult] = useState<PlaceSearch>(IDLE);

  useEffect(() => {
    if (!online || !isPlaceSearchQuery(trimmed)) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setResult({ query: trimmed, places: [], status: 'loading' });
      try {
        const response = await createGraphQLHttpClient().request<SearchPlacesQueryResponse>({
          document: SEARCH_PLACES,
          variables: { query: trimmed },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setResult({ query: trimmed, places: response.searchPlaces, status: 'ready' });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult({ query: trimmed, places: [], status: 'error' });
        }
      }
    }, PLACE_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, online, attempt]);

  if (!isPlaceSearchQuery(trimmed)) {
    // Too short or too long for the town search: it has answered, with nothing.
    return { places: [], status: trimmed ? 'ready' : 'idle' };
  }
  if (result.query !== trimmed) {
    return { places: [], status: 'idle' };
  }
  return { places: result.places, status: result.status };
}
