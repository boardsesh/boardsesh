// The rows of the list under the gym map's search field (verdict §2.3), as one
// flat list for a FlashList: typed rows, the section titles among them.

import type { FinderGym, SearchSuggestion } from '@boardsesh/gym-finder';
import { gymSearchRecentKey, type GymSearchRecent } from './gym-search-recents';

/** Your gyms listed under an empty field at most, like the recents. */
export const MAX_YOUR_GYMS = 5;

export type GymMapSuggestionItem =
  | { kind: 'suggestion'; key: string; suggestion: SearchSuggestion<FinderGym> }
  | { kind: 'nearMe'; key: string }
  | { kind: 'section'; key: string; section: 'recent' | 'yourGyms' }
  | { kind: 'recent'; key: string; recent: GymSearchRecent }
  | { kind: 'yourGym'; key: string; gym: FinderGym };

/**
 * Typing: gyms and towns in one ranked list, row 1 first (Enter opens it). An
 * empty field: Gyms near me, then Recent, then Your gyms, each under its
 * title. Empty when a typed search matched nothing: the panel says why.
 */
export function gymMapSuggestionItems({
  query,
  suggestions,
  recents,
  yourGyms,
}: {
  query: string;
  suggestions: readonly SearchSuggestion<FinderGym>[];
  recents: readonly GymSearchRecent[];
  yourGyms: readonly FinderGym[];
}): GymMapSuggestionItem[] {
  if (query.length > 0) {
    return suggestions.map((suggestion) => ({ kind: 'suggestion', key: `s:${suggestion.key}`, suggestion }));
  }
  const items: GymMapSuggestionItem[] = [{ kind: 'nearMe', key: 'near-me' }];
  if (recents.length > 0) {
    items.push({ kind: 'section', key: 'title:recent', section: 'recent' });
    for (const recent of recents) {
      items.push({ kind: 'recent', key: `r:${gymSearchRecentKey(recent)}`, recent });
    }
  }
  const mine = yourGyms.slice(0, MAX_YOUR_GYMS);
  if (mine.length > 0) {
    items.push({ kind: 'section', key: 'title:yourGyms', section: 'yourGyms' });
    for (const gym of mine) {
      items.push({ kind: 'yourGym', key: `g:${gym.slug}`, gym });
    }
  }
  return items;
}

/** Row heights before the list has measured itself: a row is at least 44 pt, a title about 34. */
const ROW_ESTIMATE = 48;
const SECTION_ESTIMATE = 34;
const ATTRIBUTION_ESTIMATE = 24;

/** The list's first height, before it reports its real one; it never shows taller than `maxHeight`. */
export function estimatedSuggestionsHeight(items: readonly GymMapSuggestionItem[], attribution: boolean): number {
  const rows = items.reduce((total, item) => total + (item.kind === 'section' ? SECTION_ESTIMATE : ROW_ESTIMATE), 0);
  return rows + (attribution ? ATTRIBUTION_ESTIMATE : 0);
}
