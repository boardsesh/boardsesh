'use client';

import { useCallback, useState } from 'react';
import { usePlaceSearch } from './use-place-search';

/**
 * The search field's state: what is typed, the town lookup for it, the
 * postcode hint, and whether the field is focused and empty (Gyms near me,
 * Recent, Your gyms).
 *
 * `?q=` on the URL ("Search all listings") arrives as `serverQuery`: the server
 * already rendered its results, so they show, with the query in the field,
 * until the climber edits it. Only then do the snapshot search and the place
 * lookup start.
 */
export function useFinderSearch({ serverQuery, online }: { serverQuery: string; online: boolean }) {
  const [query, setQuery] = useState(serverQuery);
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const [postcodeHint, setPostcodeHint] = useState(false);
  const [focused, setFocused] = useState(false);
  const showingServerResults = serverQuery.length > 0 && query === serverQuery;
  const liveQuery = showingServerResults ? '' : query;
  const { places, status: placesStatus } = usePlaceSearch(liveQuery, online, placeAttempt);

  const changeQuery = useCallback((next: string) => {
    setQuery(next);
    setPostcodeHint(false);
  }, []);
  const retryPlaces = useCallback(() => setPlaceAttempt((count) => count + 1), []);
  const showPostcodeHint = useCallback(() => setPostcodeHint(true), []);

  return {
    query,
    liveQuery,
    showingServerResults,
    searching: liveQuery.trim().length > 0,
    /** The field has focus and nothing typed: the panel offers near me, recents and your gyms. */
    emptyFocus: focused && query.trim().length === 0,
    places,
    placesStatus,
    postcodeHint,
    changeQuery,
    setFocused,
    retryPlaces,
    showPostcodeHint,
  };
}
