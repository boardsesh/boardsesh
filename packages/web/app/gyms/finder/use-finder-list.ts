'use client';

import { useMemo } from 'react';
import {
  GYM_FINDER_COPY,
  applyFinderFilter,
  copy,
  distanceCopy,
  deriveGymRowModel,
  formatDistance,
  gymMatchesFilter,
  gymsInBounds,
  haversineMeters,
  rankSearchSuggestions,
  resolveFinderState,
  snapshotNameIndex,
  sortByDistance,
  type DecodedGymSnapshot,
  type DistanceUnits,
  type FinderGym,
  type FinderState,
  type FinderStateInput,
  type GymFinderFilter,
  type GymNameIndex,
  type GymModelContext,
  type GymRowModel,
  type LatLng,
  type PlacesStatus,
  type SearchSuggestion,
} from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { FinderPermission } from './use-finder-camera';
import type { MapView } from './finder-map';

type FinderListInput = {
  /** Every gym the finder can show (`useFinderSource`): the snapshot or the fallback read. */
  gyms: DecodedGymSnapshot | null;
  status: FinderStateInput['snapshotStatus'];
  cachedAt: string | null;
  fallbackTotal?: number;
  /** The fallback is on but zoomed out too far to read: say "zoom in", with no count. */
  fallbackZoomedOut?: boolean;
  online: boolean;
  filter: GymFinderFilter;
  /** The open gym keeps its pin when a filter would hide it. */
  selectedSlug: string | null;
  view: MapView | null;
  /** Your location, else the searched place: distances show only from one of these. */
  origin: LatLng | null;
  permission: FinderPermission;
  query: string;
  places: readonly PlaceSuggestion[];
  placesStatus: PlacesStatus;
  units: DistanceUnits;
  locale: string;
  backendOrigin: string | null;
};

export type FinderList = {
  /** Gyms the map draws: the filter's, home walls left out unless shown, plus the open gym. */
  pins: FinderGym[];
  rows: GymRowModel[];
  /** Every gym in the settled view before any filter: what the Filters view counts. */
  gymsInView: FinderGym[];
  /** Your own gyms on the map, for the search field's Your gyms rows. */
  yourGyms: FinderGym[];
  suggestions: SearchSuggestion<FinderGym>[];
  state: FinderState;
  nearest: FinderGym | null;
  rowFor: (gym: FinderGym) => GymRowModel;
};

/** The name index while there is no gym data: search still ranks the town lookup's places. */
const NO_GYM_NAMES: GymNameIndex<FinderGym> = { entries: [] };

/** Bodies that list the gyms in the view. */
const LISTING_KEYS: ReadonlySet<FinderState['key']> = new Set(['area', 'truncated']);
/** Bodies whose words count or describe the gyms in the view. */
const VIEW_COUNT_KEYS: ReadonlySet<FinderState['key']> = new Set([
  'area',
  'truncated',
  'emptyArea',
  'filteredEmpty',
  'zoomedOut',
]);
/** Bodies that say the view has no gyms (or none that match). */
const ABSENCE_KEYS: ReadonlySet<FinderState['key']> = new Set(['emptyArea', 'filteredEmpty']);

/**
 * The finder's list, from its gyms, the filter and the settled view: which
 * gyms are in the area, in what order, and which state the list is in (§4.2).
 * "No gyms here match your filters" means other gyms are in view, and its
 * Clear filters resets the filter in place.
 */
export function useFinderList(input: FinderListInput): FinderList {
  const { gyms, filter, selectedSlug, view, origin, query, places, units, locale, backendOrigin } = input;

  const all = useMemo(() => gyms?.gyms ?? [], [gyms]);
  const matching = useMemo(() => applyFinderFilter(all, filter), [all, filter]);
  const pins = useMemo(() => {
    const selected = selectedSlug ? gyms?.bySlug.get(selectedSlug) : undefined;
    return selected && !gymMatchesFilter(selected, filter) ? [...matching, selected] : matching;
  }, [matching, selectedSlug, gyms, filter]);
  const yourGyms = useMemo(() => all.filter((gym) => gym.origin === 'mine'), [all]);
  // No gym data yet (the snapshot failed and no fallback read has run): towns still rank, against no gyms.
  const nameIndex = useMemo(() => (gyms ? snapshotNameIndex(gyms) : NO_GYM_NAMES), [gyms]);

  const context = useMemo<GymModelContext>(
    () => ({ origin, units, locale, backendOrigin }),
    [origin, units, locale, backendOrigin],
  );
  const rowFor = useMemo(() => (gym: FinderGym) => deriveGymRowModel(gym, context), [context]);

  const gymsInView = useMemo(() => (view ? gymsInBounds(all, view.bounds) : []), [all, view]);
  // "Before the filters": home walls stay out unless shown, as the shared state chooser expects.
  const inView = useMemo(
    () => applyFinderFilter(gymsInView, { showHomeWalls: filter.showHomeWalls }),
    [gymsInView, filter.showHomeWalls],
  );
  const matched = useMemo(() => (view ? gymsInBounds(matching, view.bounds) : []), [matching, view]);

  const nearest = useMemo(() => {
    if (!view || matched.length > 0 || matching.length === 0) {
      return null;
    }
    return sortByDistance(matching, view.center)[0]?.gym ?? null;
  }, [view, matched, matching]);

  const suggestions = useMemo(
    () =>
      query.trim()
        ? rankSearchSuggestions(query, nameIndex, places, origin ?? view?.center ?? null, {
            includeHomeWalls: filter.showHomeWalls === true,
          })
        : [],
    [nameIndex, query, places, origin, view, filter.showHomeWalls],
  );

  const state = useMemo(() => {
    const nearestDistance =
      nearest && view ? formatDistance(haversineMeters(view.center, nearest), units, locale) : null;
    const resolved = resolveFinderState({
      snapshotStatus: input.status,
      online: input.online,
      cachedAt: input.cachedAt,
      permission: input.permission,
      zoom: view?.zoom ?? 0,
      inView: inView.length,
      matched: matched.length,
      query,
      suggestions: suggestions.length,
      placesStatus: input.placesStatus,
      nearest: nearest
        ? { name: nearest.name, distance: nearestDistance ? distanceCopy(nearestDistance) : null }
        : null,
      fallbackTotal: input.fallbackTotal,
      locale,
    });
    // The fallback reads 50 gyms within 50 km of a centre. A view reaching past
    // that circle has no count worth saying ("0 gyms here" over a city the read
    // never covered), so every list body becomes "zoom in", with no count. A
    // read cut at 50 before the view's edge (`fallbackTotal` set) lists what it
    // has as "Showing the N closest of M", but never says nothing is here.
    const zoomIn =
      (input.fallbackZoomedOut && VIEW_COUNT_KEYS.has(resolved.key)) ||
      (input.fallbackTotal !== undefined && ABSENCE_KEYS.has(resolved.key));
    if (zoomIn) {
      const zoomInState: FinderState = {
        ...resolved,
        key: 'zoomedOut',
        title: null,
        body: copy(GYM_FINDER_COPY.state.zoomedOutBody),
        // Clearing filters still helps; adding a gym where the read never looked does not.
        actions: resolved.actions.filter((action) => action === 'clearFilters'),
      };
      return zoomInState;
    }
    return resolved;
  }, [
    input.status,
    input.online,
    input.cachedAt,
    input.permission,
    input.placesStatus,
    input.fallbackTotal,
    input.fallbackZoomedOut,
    view,
    inView,
    matched,
    query,
    suggestions,
    nearest,
    units,
    locale,
  ]);

  const rows = useMemo(() => {
    if (!LISTING_KEYS.has(state.key) || !view) {
      return [];
    }
    return sortByDistance(matched, origin ?? view.center).map(({ gym }) => rowFor(gym));
  }, [state.key, view, matched, origin, rowFor]);

  return { pins, rows, gymsInView, yourGyms, suggestions, state, nearest, rowFor };
}
