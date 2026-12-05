import { useEffect, useState } from 'react';

/** How long typing must pause before a search goes out. */
export const SEARCH_QUERY_DEBOUNCE_MS = 300;
/** Shorter text is not searched: one letter matches almost everything. */
export const SEARCH_QUERY_MIN_LENGTH = 2;

export type DebouncedSearchQuery = {
  /** The field's text, trimmed. */
  trimmedSearchQuery: string;
  /** The trimmed text once typing paused, or '' while it is too short. */
  debouncedSearchQuery: string;
  /** Typing has not paused yet for searchable text. */
  searchIsDebouncing: boolean;
  /** The debounced text is the field's text and long enough to search. */
  canUseSearchQuery: boolean;
};

/**
 * A search field's text, held back until typing pauses, so a word costs one
 * request instead of one per letter. Text under the minimum length clears at once.
 */
export function useDebouncedSearchQuery(
  searchQuery: string,
  { delayMs = SEARCH_QUERY_DEBOUNCE_MS, minLength = SEARCH_QUERY_MIN_LENGTH } = {},
): DebouncedSearchQuery {
  const trimmedSearchQuery = searchQuery.trim();
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');

  useEffect(() => {
    if (trimmedSearchQuery.length < minLength) {
      setDebouncedSearchQuery('');
      return;
    }

    const handle = setTimeout(() => setDebouncedSearchQuery(trimmedSearchQuery), delayMs);
    return () => clearTimeout(handle);
  }, [trimmedSearchQuery, delayMs, minLength]);

  const searchable = trimmedSearchQuery.length >= minLength;
  const searchIsDebouncing = searchable && debouncedSearchQuery !== trimmedSearchQuery;
  const canUseSearchQuery = searchable && debouncedSearchQuery === trimmedSearchQuery;

  return { trimmedSearchQuery, debouncedSearchQuery, searchIsDebouncing, canUseSearchQuery };
}
