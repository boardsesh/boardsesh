'use client';

import { useMemo } from 'react';
import {
  distanceCopy,
  deriveGymRowModel,
  formatDistance,
  gymsInBounds,
  haversineMeters,
  isHiddenHomeWall,
  rankSearchSuggestions,
  resolveFinderState,
  snapshotNameIndex,
  sortByDistance,
  type DecodedGymSnapshot,
  type DistanceUnits,
  type FinderGym,
  type FinderState,
  type GymModelContext,
  type GymRowModel,
  type LatLng,
  type PlacesStatus,
  type SearchSuggestion,
} from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import type { DirectoryFacet } from '../directory-facets';
import type { FinderPermission } from './use-finder-camera';
import type { MapView } from './finder-map';

type FinderListInput = {
  snapshot: DecodedGymSnapshot | null;
  snapshotStatus: 'loading' | 'ready' | 'error';
  online: boolean;
  facet: DirectoryFacet;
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
  /** Gyms the map draws: the facet's board type, home walls left out. */
  pins: FinderGym[];
  rows: GymRowModel[];
  suggestions: SearchSuggestion<FinderGym>[];
  state: FinderState;
  nearest: FinderGym | null;
  rowFor: (gym: FinderGym) => GymRowModel;
};

/**
 * The finder's list, from the snapshot and the settled view: which gyms are in
 * the area, in what order, and which state the list is in (§4.2). The facet
 * route is the filter, so "No gyms here match your filters" means other boards
 * are in view and Clear filters goes to all gyms.
 */
export function useFinderList(input: FinderListInput): FinderList {
  const { snapshot, facet, view, origin, query, places, units, locale, backendOrigin } = input;

  const visible = useMemo(() => (snapshot ? snapshot.gyms.filter((gym) => !isHiddenHomeWall(gym)) : []), [snapshot]);
  const pins = useMemo(
    () => (facet === 'all' ? visible : visible.filter((gym) => gym.boardTypes.includes(facet))),
    [visible, facet],
  );
  const nameIndex = useMemo(() => (snapshot ? snapshotNameIndex(snapshot) : null), [snapshot]);

  const context = useMemo<GymModelContext>(
    () => ({ origin, units, locale, backendOrigin }),
    [origin, units, locale, backendOrigin],
  );
  const rowFor = useMemo(() => (gym: FinderGym) => deriveGymRowModel(gym, context), [context]);

  const inView = useMemo(() => (view ? gymsInBounds(visible, view.bounds) : []), [visible, view]);
  const matched = useMemo(() => (view ? gymsInBounds(pins, view.bounds) : []), [pins, view]);

  const nearest = useMemo(() => {
    if (!view || matched.length > 0 || pins.length === 0) {
      return null;
    }
    return sortByDistance(pins, view.center)[0]?.gym ?? null;
  }, [view, matched, pins]);

  const suggestions = useMemo(
    () =>
      nameIndex && query.trim() ? rankSearchSuggestions(query, nameIndex, places, origin ?? view?.center ?? null) : [],
    [nameIndex, query, places, origin, view],
  );

  const state = useMemo(() => {
    const nearestDistance =
      nearest && view ? formatDistance(haversineMeters(view.center, nearest), units, locale) : null;
    return resolveFinderState({
      snapshotStatus: input.snapshotStatus,
      online: input.online,
      cachedAt: snapshot?.generatedAt ?? null,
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
      locale,
    });
  }, [
    input.snapshotStatus,
    input.online,
    input.permission,
    input.placesStatus,
    snapshot,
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
    if (state.key !== 'area' || !view) {
      return [];
    }
    return sortByDistance(matched, origin ?? view.center).map(({ gym }) => rowFor(gym));
  }, [state.key, view, matched, origin, rowFor]);

  return { pins, rows, suggestions, state, nearest, rowFor };
}
