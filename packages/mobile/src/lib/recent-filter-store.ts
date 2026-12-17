import { resolveBetaVideoFilter } from '@boardsesh/shared-schema';
import {
  SORT_OPTIONS,
  STATUS_FILTER_VALUES,
  hasActiveClimbFilters,
  normalizeRetiredFilters,
} from '@boardsesh/climb-filters';
import { statusForAuth, type ClimbFilters } from './climb-filter-types';
import { getFilterKey } from './filter-key';
import { deleteSecureValue, readSecureValue, writeSecureValue } from './secure-store-io';

export { getFilterKey };

export type RecentFilter = {
  id: string;
  label: string;
  filters: ClimbFilters;
  searchText: string;
  timestamp: number;
  /**
   * The board (`boardGeometryKey`, angle left out) the search was made on. A
   * recent search replays its filters on any board and angle, but its climb
   * name only on this board (see recentFiltersForBoard). Missing on entries
   * written before boards were recorded; those keep their name everywhere.
   */
  boardKey?: string;
};

export const RECENT_FILTERS_KEY = 'boardsesh_recent_filters';
const MAX_ITEMS = 10;

// Fields the backend only honours for authenticated users. When loading
// pills while signed out we strip these so a recent search from a previous
// signed-in session doesn't silently no-op (UI would show the pill as
// "active" but the list would be unfiltered).
export const AUTH_GATED_FIELDS = [
  'hideAttempted',
  'hideCompleted',
  'showOnlyAttempted',
  'showOnlyCompleted',
  'minUserRating',
  'onlyRatedByMe',
  'onlyFollowedAuthors',
  'onlyFavorited',
] as const satisfies ReadonlyArray<keyof ClimbFilters>;

function isValidEntry(entry: unknown): entry is RecentFilter {
  if (entry == null || typeof entry !== 'object') {
    return false;
  }
  const candidate = entry as { filters?: { sortBy?: unknown; status?: unknown }; id?: unknown; label?: unknown };
  if (typeof candidate.id !== 'string' || typeof candidate.label !== 'string') {
    return false;
  }
  const filters = candidate.filters;
  if (filters == null) {
    return false;
  }
  if (typeof filters.sortBy !== 'string' || !(SORT_OPTIONS as readonly string[]).includes(filters.sortBy)) {
    return false;
  }
  // If status is present but unknown, drop. Missing status is normalized
  // later (older app versions wrote entries before the field existed); see
  // normalizeEntry.
  if (filters.status != null && !(STATUS_FILTER_VALUES as readonly string[]).includes(filters.status as string)) {
    return false;
  }
  return true;
}

// Backfill defaults that were added after old entries were written. Without
// this, an entry missing `status` would render as "active" since
// `hasActiveClimbFilters` treats `undefined !== 'any'` as a change.
function normalizeEntry(entry: RecentFilter): RecentFilter {
  const status = entry.filters.status ?? 'any';
  // Backfill a missing status and retire legacy 'established' → 'any' (the
  // Popularity control reflects minAscents), so replayed pills never carry a
  // status the UI can't show.
  return { ...entry, filters: normalizeRetiredFilters({ ...entry.filters, status }) };
}

/**
 * A pill that still does something once normalised. An entry whose only filter
 * was one that has since been retired (the spray "Holds" filter) comes out of
 * `normalizeEntry` with nothing active and no search text, and would replay as
 * a pill that changes nothing.
 */
function stillFilters(entry: RecentFilter): boolean {
  return hasActiveClimbFilters(entry.filters) || (entry.searchText ?? '').trim() !== '';
}

function stripAuthGatedFields(filters: ClimbFilters): ClimbFilters {
  const sanitized = { ...filters };
  for (const field of AUTH_GATED_FIELDS) {
    delete sanitized[field];
  }
  return statusForAuth(sanitized, false);
}

/**
 * Read recent filter pills from secure storage. Drops entries written by
 * older app versions that carry an unknown `sortBy` or `status`. Pass
 * `isAuthenticated = false` to also strip auth-gated filters from each
 * entry — used by the climbs tab so signed-out users don't tap pills that
 * silently no-op on the backend.
 *
 * Capped at MAX_ITEMS (newest first). `addRecentFilter` already trims on write,
 * but a legacy/oversized blob would otherwise stream every entry into the
 * always-visible `Recent ▾` chip menu and the on-focus panel — both render one
 * native element per entry, so an unbounded read makes the menu unusable.
 */
export async function getRecentFilters(options?: { isAuthenticated?: boolean }): Promise<RecentFilter[]> {
  try {
    const value = await readSecureValue(RECENT_FILTERS_KEY);
    if (!value) {
      return [];
    }
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const valid = parsed.filter(isValidEntry).map(normalizeEntry).filter(stillFilters).slice(0, MAX_ITEMS);
    if (options?.isAuthenticated === false) {
      // Saved labels describe the whole search. Clearing only its personal
      // beta choice would leave a pill that promises a different filter.
      return valid
        .filter((entry) => resolveBetaVideoFilter(entry.filters) !== 'without_my_beta')
        .map((entry) => ({ ...entry, filters: stripAuthGatedFields(entry.filters) }));
    }
    return valid;
  } catch {
    return [];
  }
}

export async function addRecentFilter(
  label: string,
  filters: ClimbFilters,
  searchText: string,
  boardKey: string,
): Promise<void> {
  try {
    const existing = await getRecentFilters();
    const filterKey = getFilterKey(filters, searchText);

    // A named search belongs to its board (the name only replays there), so the
    // same name on another board is a separate recent. Without a name the board
    // doesn't matter. An entry saved before boards were recorded is replaced.
    const named = searchText.trim() !== '';
    const isSameSearch = (entry: RecentFilter) =>
      getFilterKey(entry.filters, entry.searchText) === filterKey &&
      (!named || entry.boardKey === undefined || entry.boardKey === boardKey);
    const deduplicated = existing.filter((entry) => !isSameSearch(entry));

    const newEntry: RecentFilter = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      label,
      filters,
      searchText,
      timestamp: Date.now(),
      boardKey,
    };

    const updated = [newEntry, ...deduplicated].slice(0, MAX_ITEMS);
    await writeSecureValue(RECENT_FILTERS_KEY, JSON.stringify(updated));
  } catch {
    // Storage failure is non-critical
  }
}

export async function clearRecentFilters(): Promise<void> {
  try {
    await deleteSecureValue(RECENT_FILTERS_KEY);
  } catch {
    // Storage failure is non-critical
  }
}

// Re-exported for test setup convenience.
export const _AUTH_GATED_FIELDS_FOR_TESTS = AUTH_GATED_FIELDS;
