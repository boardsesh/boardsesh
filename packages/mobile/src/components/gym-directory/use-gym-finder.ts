// The gym map's state and actions, shared by its two shells:
//  - the root stack's full-screen map with one draggable panel over it
//    (`GymFinderMapScreen`: Home's Gyms near you, Gyms you run);
//  - the board picker's copy, a map card over the list inside the picker's
//    sheet (`GymFinderCardScreen`), where a second draggable panel would be a
//    sheet on a sheet (docs/mobile/mobile-sheets-vs-routes.md).
//
// Everything a climber does here is the same in both: pan or search to look
// somewhere, filter by board type, open a gym to see its boards, pick a board
// to make it active. Only the frame differs, so the frame is the only thing
// each shell owns; the one thing the hook needs back from it is how to bring a
// row into view after a pin tap (`revealRow`).
//
// This hook only composes three focused ones, called in dependency order:
//  - `useGymFinderData`: the filter, the view centre and the gyms loaded around it;
//  - `useGymFinderSelection`: the open gym, the camera, and what a pick does;
//  - `useGymFinderSearch`: the field, its gym suggestions, and its picks.

import { useCallback, useEffect, useRef } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { gymFinderLocateTapped } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { useDeviceLocation } from '../../lib/use-device-location';
import { useDistanceLabel } from '../../lib/gym-finder-distance';
import { useGymFinderData } from './use-gym-finder-data';
import { useGymFinderRows } from './use-gym-finder-rows';
import { useGymFinderSearch } from './use-gym-finder-search';
import { useGymFinderSelection } from './use-gym-finder-selection';

export type UseGymFinderOptions = {
  /**
   * Bring the row with this key into view: a pin was tapped. The panel shell
   * also nudges its panel up; the card shell scrolls its list.
   */
  revealRow: (rowKey: string) => void;
  /**
   * Whether to lay out for the map before it has said whether it can draw.
   * The card shell starts folded in a browser, which never has the native
   * map, so no empty card flashes before the list. Default true.
   */
  mapAvailableOnOpen?: boolean;
};

export function useGymFinder({ revealRow, mapAvailableOnOpen = true }: UseGymFinderOptions) {
  // A climber who says no to the prompt may ask again from the card: Android's
  // second ask, or Settings once only Settings can turn it on. Coming back
  // from Settings (the card's, or the quiet Use my location's) reads the
  // permission again, so a grant there centres the map with no second tap.
  const location = useDeviceLocation({ retryAfterDenial: true, rereadWhenActive: true });
  const { returnTo, source, from, boardType } = useLocalSearchParams<{
    returnTo?: string;
    source?: string;
    from?: string;
    /** The picker's "Search gyms" for a board it heard: open filtered to its type. */
    boardType?: string;
  }>();

  const distanceLabel = useDistanceLabel();
  const data = useGymFinderData({ deviceCoords: location.coords, initialBoardType: boardType });

  // On open, use location only if the climber already allowed it: the map and
  // nearby queries default to it. Never the system prompt here; that comes
  // from a tap on "See gyms near you" (GymLocationPrompt). A typed place
  // search works without location. Through a ref so this runs exactly once.
  const requestLocationIfAllowedRef = useRef(location.requestIfAllowed);
  requestLocationIfAllowedRef.current = location.requestIfAllowed;
  useEffect(() => {
    void requestLocationIfAllowedRef.current();
  }, []);

  const selection = useGymFinderSelection({
    revealRow,
    mapAvailableOnOpen,
    route: { returnTo, source, from },
    location,
    data,
  });
  const search = useGymFinderSearch({ deviceCoords: location.coords, distanceLabel, data, selection });

  // ⌖ on the map: back to you. Without a fix it asks, when it may, and flies once one arrives.
  const { coords, permission, request } = location;
  const { moveCameraTo } = selection;
  const pendingLocate = useRef(false);
  const locate = useCallback(() => {
    const event = gymFinderLocateTapped('gyms_map');
    track(event.name, event.properties);
    if (coords) {
      moveCameraTo(coords);
    } else if (permission !== 'blocked') {
      pendingLocate.current = true;
      void request();
    }
  }, [coords, permission, request, moveCameraTo]);
  useEffect(() => {
    if (pendingLocate.current && coords) {
      pendingLocate.current = false;
      moveCameraTo(coords);
    }
  }, [coords, moveCameraTo]);

  const rows = useGymFinderRows({
    gyms: data.gyms,
    expandedGymUuid: selection.expandedGymUuid,
    expandedGymBoards: selection.expandedGymRoster,
    expandedGymBoardsPending: selection.expandedGymRosterPending,
    expandedGymDetail: selection.expandedGymDetail,
    selectedId: selection.selectedId,
    gymsLoading: data.gymsLoading,
    loadFailed: data.lookupFailed,
    onRetry: data.retrySearch,
    truncatedTotal: data.truncatedTotal,
    distanceOrigin: search.distanceOrigin,
    distanceLabel,
  });

  const hasNameFilter = Boolean(data.appliedFilter.name?.trim());

  // A plain object, as before: `location` is a fresh object every render, and
  // both shells read fields, never the object's identity. The three hooks'
  // own results are memoized.
  return {
    location,
    center: data.center,
    // map
    mapRef: selection.mapRef,
    showMap: selection.showMap,
    mapAvailable: selection.mapAvailable,
    mapAttempt: selection.mapAttempt,
    markers: data.markers,
    selectedId: selection.selectedId,
    handleRegionChange: data.handleRegionChange,
    readCamera: data.readCamera,
    onMarkerPress: selection.onMarkerPress,
    handleMapUnavailable: selection.handleMapUnavailable,
    handleMapReady: selection.handleMapReady,
    retryMap: selection.retryMap,
    locate,
    // list
    rows,
    onPressGym: selection.onPressGym,
    activate: selection.activate,
    onEditBoard: selection.onEditBoard,
    onEditGym: selection.onEditGym,
    onClaimGym: selection.onClaimGym,
    onOpenGym: selection.onOpenGym,
    // search
    inputText: search.inputText,
    searchLabel: search.searchLabel,
    isGeocoding: search.isGeocoding,
    onChangeSearchText: search.onChangeSearchText,
    onSubmitSearch: search.onSubmitSearch,
    onSelectPlace: search.onSelectPlace,
    clearSearch: search.clearSearch,
    onSelectGym: search.onSelectGym,
    gymSuggestions: search.gymSuggestions,
    isUpdating: data.isUpdating,
    // With gyms on screen a failed refresh is the status pill; with none, the error row.
    refreshFailed: data.lookupFailed && data.gyms.length > 0,
    retrySearch: data.retrySearch,
    // filters: only meaningful once there is a place to query
    filtersShown: data.center !== null || hasNameFilter,
    appliedFilter: data.appliedFilter,
    layoutOptions: data.layoutOptions,
    sizeOptions: data.sizeOptions,
    onToggleBoardType: data.onToggleBoardType,
    onToggleLayout: data.onToggleLayout,
    onToggleSize: data.onToggleSize,
    onToggleMultiBoardType: data.onToggleMultiBoardType,
    onClearFilters: data.onClearFilters,
    // nowhere to look yet: the location prompt stands in for the list
    locationPromptShown: data.center === null && !hasNameFilter,
    // claim
    claimTargetGym: selection.claimTargetGym,
    claimSheetRef: selection.claimSheetRef,
    onClaimSheetClosed: selection.onClaimSheetClosed,
    closeScreen: selection.closeScreen,
  };
}

export type GymFinder = ReturnType<typeof useGymFinder>;
