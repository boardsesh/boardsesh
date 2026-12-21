// Which gyms the gym finder has loaded, and around where.
//
// This hook owns the board filter, the view centre (a town or gym the search
// moved to, or where a pan settled), the debounce that turns camera moves and
// chip taps into one read, and that read's states: loading, a failed lookup
// (never "no gyms"), and the 50-closest cap. Search and selection only see what
// it returns, so the source can change (the cached gym snapshot, #8961) without
// touching them.

import { useCallback, useMemo, useRef, useState } from 'react';
import type { BoardName } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { useIsBoardTypeVisible } from '../../hooks/use-board-visibility';
import { useGymFinderGyms } from '../../lib/graphql/hooks/gym-finder';
import type { Coords } from '../../lib/use-device-location';
import { useDiscoverySearch } from '../../lib/use-discovery-search';
import { useRetainedQueryData } from '../../lib/use-retained-query-data';
import {
  DEFAULT_WALL_FINDER_FILTER,
  buildLayoutOptions,
  buildSizeOptions,
  clearWallFinderChipFilters,
  initialWallFinderFilter,
  toggleBoardTypeFilter,
  toggleLayoutFilter,
  toggleMultiBoardTypeFilter,
  toggleSizeFilter,
  type WallFinderFilter,
} from '../../lib/wall-finder-filter';
import { zoomedInToSearch } from './map-search-zoom';
import { boardTypesFromSummaries, gymMapMarkers, type FinderGym } from './gym-list-rows';

// How far the camera must have moved before a settled pan is worth a new read.
// The radius queried is 50km, so a sub-~4km nudge isn't worth a refetch, and
// the threshold also absorbs the camera settling after a flight we asked for,
// so it doesn't read as a user pan.
const MIN_MOVE_DEG = 0.04;
const NO_GYMS: readonly GymFinderGym[] = [];

function movedEnough(first: Coords, second: Coords): boolean {
  const latitudeDelta = first.latitude - second.latitude;
  const longitudeDelta = first.longitude - second.longitude;
  return latitudeDelta * latitudeDelta + longitudeDelta * longitudeDelta >= MIN_MOVE_DEG * MIN_MOVE_DEG;
}

export type UseGymFinderDataOptions = {
  /** The device fix: the centre until a search or a pan chooses one. */
  deviceCoords: Coords | null;
  /** The picker's "Search gyms" for a board it heard: open filtered to its type. */
  initialBoardType?: string;
};

export function useGymFinderData({ deviceCoords, initialBoardType }: UseGymFinderDataOptions) {
  // The applied filter: a typed name plus the chips. Filters apply on submit,
  // so typing doesn't fire a request per keystroke. A board type that stops
  // being visible leaves the filter, with the layout and size chips under it.
  const isBoardTypeVisible = useIsBoardTypeVisible();
  const [storedFilter, setAppliedFilter] = useState<WallFinderFilter>(() => initialWallFinderFilter(initialBoardType));
  const appliedFilter = useMemo(() => {
    if (!storedFilter.boardTypes?.some((type) => !isBoardTypeVisible(type))) {
      return storedFilter;
    }
    const boardTypes = storedFilter.boardTypes.filter(isBoardTypeVisible);
    return { ...clearWallFinderChipFilters(storedFilter), boardTypes };
  }, [storedFilter, isBoardTypeVisible]);
  if (storedFilter !== appliedFilter) {
    setAppliedFilter(appliedFilter);
  }

  // The chosen view (a searched place, a picked gym or a settled pan) wins;
  // without one, the device fix.
  const [viewCenter, setViewCenter] = useState<Coords | null>(null);
  const center = viewCenter ?? deviceCoords ?? null;

  // Refs mirror state so the stable, debounced handlers read fresh values
  // without being torn down and rebuilt on every pan.
  const appliedFilterRef = useRef(appliedFilter);
  appliedFilterRef.current = appliedFilter;
  const viewCenterRef = useRef(viewCenter);
  viewCenterRef.current = viewCenter;
  const deviceCoordsRef = useRef(deviceCoords);
  deviceCoordsRef.current = deviceCoords;
  // The target of the last camera flight we asked for (a search, a row tap, a
  // reset). The settle near it must NOT be read as a user pan.
  const programmaticTargetRef = useRef<Coords | null>(null);
  // The zoom of the last camera move: zoomed out past a region (the world view
  // with location off, or back out to it), a pan is no place to search around.
  const cameraZoomRef = useRef<number | undefined>(undefined);

  const resolveCameraCenter = useCallback((next: Coords, current: Coords | null) => {
    const target = programmaticTargetRef.current;
    if (target && !movedEnough(next, target)) {
      programmaticTargetRef.current = null;
      return current;
    }
    if (!zoomedInToSearch(cameraZoomRef.current, current !== null)) {
      return current;
    }
    if (current && !movedEnough(next, current)) {
      return current;
    }
    programmaticTargetRef.current = null;
    setViewCenter(next);
    return next;
  }, []);
  const { search, isDebouncing, cameraMoved, resetSearch } = useDiscoverySearch(center, appliedFilter, {
    resolveCameraCenter,
  });
  const handleRegionChange = useCallback(
    (coords: Coords, zoom?: number) => {
      cameraZoomRef.current = zoom;
      cameraMoved(coords);
    },
    [cameraMoved],
  );
  /** The camera is flying to `coords` (null: somewhere untracked, the world view). */
  const expectCameraSettle = useCallback((coords: Coords | null) => {
    programmaticTargetRef.current = coords;
  }, []);

  // Gyms only: standalone boards left the finder (the picker's Near you shelf
  // lists them), so a pan no longer spends the 20-a-minute board search.
  const gymQuery = useGymFinderGyms(search.center, search.filter);
  const gymConnection = useRetainedQueryData(gymQuery);
  const gymsLoading = gymQuery.isLoading;
  const isUpdating = isDebouncing || gymQuery.isFetching;
  const lookupFailed = !isUpdating && gymQuery.isError;
  const { refetch: refetchGyms } = gymQuery;
  const retrySearch = useCallback(() => {
    if (search.center !== null || search.filter.name?.trim()) {
      void refetchGyms();
    }
  }, [refetchGyms, search.center, search.filter.name]);

  const loadedGyms = gymConnection?.gyms ?? NO_GYMS;
  const gyms = useMemo<FinderGym[]>(
    () =>
      loadedGyms
        .map((gym) => ({ ...gym, boardTypes: boardTypesFromSummaries(gym).filter(isBoardTypeVisible) }))
        .filter((gym) => !search.filter.multiBoardTypeOnly || gym.boardTypes.length > 1),
    [loadedGyms, isBoardTypeVisible, search.filter.multiBoardTypeOnly],
  );
  // The page holds the 50 closest; say so when more matched (a name search
  // without a centre is not "closest", so it says nothing).
  const truncatedTotal =
    search.center !== null && gymConnection && gymConnection.totalCount > gymConnection.gyms.length
      ? gymConnection.totalCount
      : null;
  const markers = useMemo(() => gymMapMarkers(gyms), [gyms]);

  // Nested filter chips, derived from board-constants so they're deterministic
  // and don't vanish as the user narrows. Layouts appear once a single board type
  // is chosen; sizes once a single layout is chosen (both gated inside the
  // builders, which return [] otherwise).
  const layoutOptions = useMemo(() => buildLayoutOptions(appliedFilter), [appliedFilter]);
  const sizeOptions = useMemo(() => buildSizeOptions(appliedFilter), [appliedFilter]);

  /**
   * Look around a chosen point (a town, a postcode, a gym), name filter off.
   * `fitFilter` adjusts the rest first: a picked gym drops the chips that hide it.
   */
  const lookAt = useCallback(
    (coords: Coords, fitFilter?: (filter: WallFinderFilter) => WallFinderFilter) => {
      const unnamed = { ...appliedFilterRef.current, name: undefined };
      const filter = fitFilter ? fitFilter(unnamed) : unnamed;
      setViewCenter(coords);
      setAppliedFilter(filter);
      resetSearch({ center: coords, filter });
    },
    [resetSearch],
  );
  /** Filter gyms by a typed name around wherever the view is now. */
  const filterByName = useCallback(
    (name: string) => {
      const filter = { ...appliedFilterRef.current, name };
      setAppliedFilter(filter);
      resetSearch({ center: viewCenterRef.current ?? deviceCoordsRef.current ?? null, filter });
    },
    [resetSearch],
  );
  /** Enter on an empty field: every filter off, around wherever the view is now. */
  const resetFilter = useCallback(() => {
    setAppliedFilter(DEFAULT_WALL_FINDER_FILTER);
    resetSearch({
      center: viewCenterRef.current ?? deviceCoordsRef.current ?? null,
      filter: DEFAULT_WALL_FINDER_FILTER,
    });
  }, [resetSearch]);
  /**
   * Drop the chosen view: back to the device fix, or nowhere without one.
   * Returns the fix it went back to, for the camera to follow.
   */
  const leaveView = useCallback(
    ({ clearFilters }: { clearFilters: boolean }): Coords | null => {
      if (clearFilters) {
        setAppliedFilter(DEFAULT_WALL_FINDER_FILTER);
      }
      const fix = deviceCoordsRef.current ?? null;
      setViewCenter(null);
      resetSearch({ center: fix, filter: clearFilters ? DEFAULT_WALL_FINDER_FILTER : appliedFilterRef.current });
      return fix;
    },
    [resetSearch],
  );

  // Chip toggles update immediately; the read is debounced. They are
  // orthogonal to a place search (a place relocates, it isn't a filter term).
  // The nested-tier clearing (layouts are board-type-scoped, sizes are
  // layout-scoped) lives in the pure helpers so it stays unit-testable.
  const onToggleBoardType = useCallback((boardName: BoardName) => {
    setAppliedFilter((previous) => toggleBoardTypeFilter(previous, boardName));
  }, []);
  const onToggleLayout = useCallback((layoutId: number) => {
    setAppliedFilter((previous) => toggleLayoutFilter(previous, layoutId));
  }, []);
  const onToggleSize = useCallback((sizeIds: number[]) => {
    setAppliedFilter((previous) => toggleSizeFilter(previous, sizeIds));
  }, []);
  const onToggleMultiBoardType = useCallback(() => {
    setAppliedFilter((previous) => toggleMultiBoardTypeFilter(previous));
  }, []);
  // The chip-row "Clear" wipes every chip filter but leaves the name/place
  // search and viewport alone (the search field has its own clear).
  const onClearFilters = useCallback(() => {
    setAppliedFilter((previous) => clearWallFinderChipFilters(previous));
  }, []);

  return useMemo(
    () => ({
      center,
      viewCenter,
      appliedFilter,
      /** The filter of the read on screen (debounced), which the expanded gym's boards follow. */
      committedFilter: search.filter,
      gyms,
      /** The gyms as loaded, before the board-type pass: the search's name pool. */
      loadedGyms,
      markers,
      gymsLoading,
      isUpdating,
      lookupFailed,
      truncatedTotal,
      retrySearch,
      layoutOptions,
      sizeOptions,
      onToggleBoardType,
      onToggleLayout,
      onToggleSize,
      onToggleMultiBoardType,
      onClearFilters,
      handleRegionChange,
      expectCameraSettle,
      lookAt,
      filterByName,
      resetFilter,
      leaveView,
    }),
    [
      center,
      viewCenter,
      appliedFilter,
      search.filter,
      gyms,
      loadedGyms,
      markers,
      gymsLoading,
      isUpdating,
      lookupFailed,
      truncatedTotal,
      retrySearch,
      layoutOptions,
      sizeOptions,
      onToggleBoardType,
      onToggleLayout,
      onToggleSize,
      onToggleMultiBoardType,
      onClearFilters,
      handleRegionChange,
      expectCameraSettle,
      lookAt,
      filterByName,
      resetFilter,
      leaveView,
    ],
  );
}

export type GymFinderData = ReturnType<typeof useGymFinderData>;
