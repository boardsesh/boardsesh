// The Logbook's filter, sort and climb-name state, and the analytics for every
// change to it. `useLogbookSearch` holds the state; this adds the 300 ms name
// debounce and one stable handler per control surface, each of which tracks
// its change once before committing it.

import {
  logbookFilterChanged,
  logbookSearched,
  logbookSortChanged,
  type AnalyticsEventProperties,
  type LogbookChangeSurface,
} from '@boardsesh/analytics';
import {
  DEFAULT_LOGBOOK_FILTERS,
  logbookSortKeyOf,
  type LogbookFilterState,
  type LogbookSortState,
} from '@boardsesh/logbook';
import { useCallback, useEffect, useRef } from 'react';
import { track } from '../../lib/analytics';
import { normalizeSearchName } from '../../lib/search-name';
import { useLogbookSearch } from './use-logbook-search';

const SEARCH_DEBOUNCE_MS = 300;

/** Sends a `{ name, properties }` pair from `@boardsesh/analytics`' logbook builders. */
function trackLogbookEvent({ name, properties }: { name: string; properties: AnalyticsEventProperties }) {
  track(name, properties);
}

export type UseLogbookFiltersOptions = {
  /**
   * Load and save the filters + sort (your own logbook). Someone else's keeps
   * them for the visit. Read once at mount (see `useLogbookSearch`).
   */
  persist: boolean;
  /** True when the viewer owns this logbook, sent with every logbook event. */
  own: boolean;
  /** The Logbook screen's route scope: set over the defaults at mount, never saved (see `useLogbookSearch`). */
  initialFilters?: Partial<LogbookFilterState> | null;
};

export function useLogbookFilters({ persist, own, initialFilters }: UseLogbookFiltersOptions) {
  // Logbook search/filter/sort state. The name is typed in the filter sheet (or
  // the Logbook screen's bar) and debounced before it commits to the query. Only
  // your own logbook saves its filters; someone else's keeps them for the visit.
  const { filters, sort, name, setName, setSort, setFilters, reset, hydrated } = useLogbookSearch({
    persist,
    initialFilters,
  });
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The term typed but not yet committed (null once it commits or is cleared),
  // so a bar field never re-seeds an older committed term over the typing.
  const pendingNameRef = useRef<string | null>(null);
  const committedNameRef = useRef(name);
  committedNameRef.current = name;

  useEffect(() => () => clearTimeout(debounceTimerRef.current ?? undefined), []);

  // Each change is instrumented before it commits. Privacy: the changed field
  // NAMES go as a sorted comma-joined string (analytics values are scalar), never
  // the grade, date or setter values; `surface` says which control made it.
  const changeFilters = useCallback(
    (patch: Partial<LogbookFilterState>, surface: LogbookChangeSurface) => {
      trackLogbookEvent(logbookFilterChanged({ fields: Object.keys(patch).sort().join(','), surface, own }));
      setFilters(patch);
    },
    [setFilters, own],
  );
  const changeSort = useCallback(
    (nextSort: LogbookSortState, surface: LogbookChangeSurface) => {
      const { key, direction } = logbookSortKeyOf(nextSort);
      trackLogbookEvent(
        logbookSortChanged({
          preset: nextSort.mode === 'preset' ? nextSort.preset : 'custom',
          sortKey: key,
          direction,
          surface,
          own,
        }),
      );
      setSort(nextSort);
    },
    [setSort, own],
  );
  // One stable handler per surface, so the memo'd row, rail and sheet hold.
  const handleCapsuleFilters = useCallback(
    (patch: Partial<LogbookFilterState>) => changeFilters(patch, 'capsule'),
    [changeFilters],
  );
  const handleRailFilters = useCallback(
    (patch: Partial<LogbookFilterState>) => changeFilters(patch, 'rail'),
    [changeFilters],
  );
  const handleSheetFilters = useCallback(
    (patch: Partial<LogbookFilterState>) => changeFilters(patch, 'sheet'),
    [changeFilters],
  );
  const handleTokenFilters = useCallback(
    (patch: Partial<LogbookFilterState>) => changeFilters(patch, 'token'),
    [changeFilters],
  );
  const handleCapsuleSort = useCallback((nextSort: LogbookSortState) => changeSort(nextSort, 'capsule'), [changeSort]);
  const handleSheetSort = useCallback((nextSort: LogbookSortState) => changeSort(nextSort, 'sheet'), [changeSort]);
  const handleTokenSort = useCallback((nextSort: LogbookSortState) => changeSort(nextSort, 'token'), [changeSort]);

  // The name field (the sheet's, or the Logbook screen's bar) reports every
  // keystroke; the term commits 300 ms after the last one. Privacy: only the
  // committed term's length is tracked, never its text, and clearing back to ''
  // is not a search.
  const handleNameChange = useCallback(
    (text: string) => {
      const nextName = normalizeSearchName(text);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      pendingNameRef.current = nextName;
      debounceTimerRef.current = setTimeout(() => {
        pendingNameRef.current = null;
        setName(nextName);
        if (nextName) {
          trackLogbookEvent(logbookSearched({ length: nextName.length, own }));
        }
      }, SEARCH_DEBOUNCE_MS);
    },
    [setName, own],
  );
  /** The term as typed but not yet committed, else the committed one (`useHeaderSearchField`). */
  const readPendingName = useCallback(() => pendingNameRef.current ?? committedNameRef.current, []);
  const cancelPendingName = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    pendingNameRef.current = null;
  }, []);
  // The field's ×, the name token and Reset clear the committed term at once.
  const clearName = useCallback(() => {
    cancelPendingName();
    setName('');
  }, [cancelPendingName, setName]);

  const handleReset = useCallback(() => {
    cancelPendingName();
    trackLogbookEvent(logbookFilterChanged({ fields: 'reset', surface: 'sheet', own }));
    reset();
  }, [cancelPendingName, reset, own]);

  // The empty state's "Clear filters": every filter and the name, not the sort.
  const handleClearFilters = useCallback(() => {
    cancelPendingName();
    trackLogbookEvent(logbookFilterChanged({ fields: 'all', surface: 'empty_state', own }));
    setName('');
    setFilters(DEFAULT_LOGBOOK_FILTERS);
  }, [cancelPendingName, setName, setFilters, own]);

  return {
    filters,
    sort,
    /** The committed climb-name term. */
    name,
    /** True once persisted prefs have loaded (or there were none to load). */
    hydrated,
    /** Tracks a filter patch from `surface`, then commits it. */
    changeFilters,
    handleCapsuleFilters,
    handleRailFilters,
    handleSheetFilters,
    handleTokenFilters,
    handleCapsuleSort,
    handleSheetSort,
    handleTokenSort,
    /** Every keystroke of a name field (the sheet's or the bar's); commits 300 ms after the last. */
    handleNameChange,
    /** The pending term, else the committed one: a bar field's `readPendingName`. */
    readPendingName,
    clearName,
    /** The sheet's Reset: filters, sort and name. */
    handleReset,
    /** The empty state's Clear filters: every filter and the name, not the sort. */
    handleClearFilters,
  };
}

export type LogbookFilters = ReturnType<typeof useLogbookFilters>;
