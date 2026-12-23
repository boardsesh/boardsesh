import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { gymFinderGymPicked, gymFinderLocateTapped } from '@boardsesh/analytics';
import {
  clusterExpansion,
  deriveGymRowModel,
  gymMatchesFilter,
  gymsInBounds,
  MAX_LISTED_IN_VIEW,
  resolveFinderState,
  sortByDistance,
  type FinderGym,
  type FinderStateInput,
  type GymModelContext,
  type LatLng,
} from '@boardsesh/gym-finder';
import type { SearchGymsFinderQueryResponse } from '@boardsesh/graphql/operations';
import { track } from '../../lib/analytics';
import { BACKEND_URL } from '../../lib/env';
import { deviceDistanceUnits } from '../../lib/gym-finder-distance';
import { useDeviceLocation, type DeviceLocation } from '../../lib/use-device-location';
import { selectEffectiveOffline, useConnectivityField } from '../../lib/connectivity/use-connectivity';
import { GYM_FINDER_RADIUS_KM, useGymFinderGyms } from '../../lib/graphql/hooks/gym-finder';
import {
  fallbackCoverage,
  fallbackReadOf,
  nextFallbackCentre,
  stateWithinFallbackReach,
  type FallbackRead,
} from '../../lib/gym-map/fallback-reach';
import { fallbackWithOwnGyms, finderGymsFromSearch } from '../../lib/gym-map/fallback-gyms';
import { gymMapStartBoardTypes, gymMapStartCamera, type GymMapStartRoute } from '../../lib/gym-map/gym-map-start';
import { gymsForList, mapMarkers, markersCoarsened } from '../../lib/gym-map/map-viewport';
import { slugFromMarkerId } from '../../lib/gym-map/map-pins';
import { prefetchGymCard } from '../../lib/gym-map/use-gym-place-card';
import { useGymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { useGymSnapshot, type GymSnapshotState } from '../../lib/gym-map/use-gym-snapshot';
import { useLastKnownOrigin } from '../../lib/gym-map/use-last-known-origin';
import { useGymFinderPicks, type GymFinderRoute } from '../gym-directory/use-gym-finder-picks';
import type { GymPanelDetent } from '../gym-directory/use-gym-panel-gesture';
import type { GymMapPanelHandle } from './GymMapPanel';
import { PANEL_AFTER_SEARCH_GYM_PICK, panelAfterPick, panelAfterSearchPick } from './gym-map-panel-steps';
import { NEAR_ZOOM, useGymMapCamera } from './use-gym-map-camera';
import { useGymFinderFilter } from './use-gym-finder-filter';
import { useGymMapSearch } from './use-gym-map-search';
import { useAllListings } from './use-all-listings';

const SURFACE = 'gyms_map';
type FallbackAnswer = SearchGymsFinderQueryResponse['searchGyms'];
const NO_FILTER = {};
const NO_PREFETCH = () => undefined;

function finderPermission(location: DeviceLocation): FinderStateInput['permission'] {
  if (location.status === 'unavailable' || !location.permissionChecked) {
    return 'unavailable';
  }
  if (location.permission === 'granted') {
    return 'granted';
  }
  return location.permission === 'blocked' ? 'denied' : 'undetermined';
}

function snapshotStatusOf(
  state: GymSnapshotState,
  fallback: { hasData: boolean; failed: boolean },
): FinderStateInput['snapshotStatus'] {
  if (state.snapshot) {
    return state.refreshFailed ? 'error' : 'ready';
  }
  if (state.status !== 'failed') {
    return 'loading';
  }
  if (fallback.hasData) {
    return 'fallback';
  }
  return fallback.failed ? 'error' : 'loading';
}

/**
 * The offline pill's "gyms as of": when the copy on screen was fetched or last
 * confirmed current, not when the server built it (QA on #8991).
 */
function cachedAtOf(updatedAt: number, generatedAt: string): string {
  return updatedAt > 0 ? new Date(updatedAt).toISOString() : generatedAt;
}

/**
 * Everything the full-screen gym map shows (epic #8961): gyms from the cached
 * snapshot (or the capped `searchGyms` read when it can't be had), the list
 * and pins for the settled view, the selected gym, and the state line. Pans
 * cost no queries.
 */
export function useGymMapScreen() {
  // `boardType`: opened from a board row's "Search gyms", that type starts
  // picked. The picker card's Expand also hands over its view (gym-map-start.ts).
  const route = useLocalSearchParams<GymFinderRoute & GymMapStartRoute>();
  const [start] = useState(() => gymMapStartCamera(route, NEAR_ZOOM));
  const picks = useGymFinderPicks(route);
  const copy = useGymFinderCopy();
  const queryClient = useQueryClient();
  const snapshotState = useGymSnapshot();
  const location = useDeviceLocation({ retryAfterDenial: true, rereadWhenActive: true });
  const online = !useConnectivityField(selectEffectiveOffline);
  const panelRef = useRef<GymMapPanelHandle>(null);
  const [detent, setDetent] = useState<GymPanelDetent>('medium');
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  /** A tapped cluster whose gyms share one spot: the panel lists just them until closed. */
  const [sameSpot, setSameSpot] = useState<readonly FinderGym[] | null>(null);
  const [placeOrigin, setPlaceOrigin] = useState<LatLng | null>(null);
  const [mapAvailable, setMapAvailable] = useState(true);
  const { filter, actions: filterActions } = useGymFinderFilter(gymMapStartBoardTypes(route.boardType));

  const { coords, requestIfAllowed } = location;
  useEffect(() => {
    void requestIfAllowed();
  }, [requestIfAllowed]);
  // The phone's last position answers at once; a fresh fix can take seconds.
  const lastKnown = useLastKnownOrigin();
  const deviceOrigin = useMemo(
    () => (coords ? { lat: coords.latitude, lng: coords.longitude } : lastKnown.origin),
    [coords, lastKnown.origin],
  );
  const { snapshot } = snapshotState;
  const camera = useGymMapCamera({
    snapshot,
    deviceOrigin,
    detent,
    ready: coords !== null || lastKnown.settled,
    start,
  });
  const { viewport, flyTo } = camera;

  // The fallback reads 50 gyms around the view's centre, only once the snapshot
  // has failed. It reads again once the centre leaves what the last read
  // covered, and its counts speak for the view only inside that reach.
  const fallbackActive = snapshotState.status === 'failed';
  const [fallbackCentre, setFallbackCentre] = useState<LatLng | null>(null);
  // The answer in hand and the read it came from: while a pan's read loads, the
  // last answer stays on screen and is judged from its own centre.
  const [fallbackRead, setFallbackRead] = useState<{ answer: FallbackAnswer; read: FallbackRead } | null>(null);
  const lastRead = fallbackRead?.read ?? null;
  useEffect(() => {
    if (!fallbackActive) {
      return;
    }
    setFallbackCentre((current) => nextFallbackCentre(current, viewport, lastRead));
  }, [fallbackActive, viewport, lastRead]);
  const fallbackCoords = useMemo(
    () => (fallbackCentre ? { latitude: fallbackCentre.lat, longitude: fallbackCentre.lng } : null),
    [fallbackCentre],
  );
  const fallbackQuery = useGymFinderGyms(fallbackActive ? fallbackCoords : null, NO_FILTER);
  const fallbackData = fallbackQuery.data;
  if (fallbackData && fallbackCentre && !fallbackQuery.isPlaceholderData && fallbackRead?.answer !== fallbackData) {
    const { gyms: rows, totalCount } = fallbackData;
    setFallbackRead({
      answer: fallbackData,
      read: fallbackReadOf(fallbackCentre, rows, totalCount, GYM_FINDER_RADIUS_KM),
    });
  }
  // Home walls leave the read at 2 dp and hidden, as in the snapshot; your own always show.
  const { ownGyms } = snapshotState;
  const fallbackGyms = useMemo(
    () => fallbackWithOwnGyms(finderGymsFromSearch(fallbackData?.gyms ?? []), ownGyms),
    [fallbackData, ownGyms],
  );
  const gyms = snapshot?.gyms ?? fallbackGyms;
  const bySlug = useMemo(
    () => snapshot?.bySlug ?? new Map(fallbackGyms.map((gym) => [gym.slug, gym])),
    [snapshot, fallbackGyms],
  );

  const origin = deviceOrigin ?? placeOrigin;
  const units = useMemo(deviceDistanceUnits, []);
  const context = useMemo<GymModelContext>(
    () => ({ origin, units, locale: copy.locale, backendOrigin: BACKEND_URL }),
    [origin, units, copy.locale],
  );

  const listed = useMemo(() => gymsForList(gyms, viewport, origin, filter), [gyms, viewport, origin, filter]);
  // The view before the filters, for the Filters counts and "{{count}} without filters".
  const gymsInView = useMemo(() => gymsInBounds(gyms, viewport.bounds), [gyms, viewport.bounds]);
  const showHomeWalls = filter.showHomeWalls === true;
  const inView = useMemo(
    () => gymsInView.filter((gym) => gymMatchesFilter(gym, { showHomeWalls })).length,
    [gymsInView, showHomeWalls],
  );
  const coarsenedRef = useRef(false);
  const markers = useMemo(() => {
    const next = mapMarkers(gyms, viewport, { selectedSlug, coarsened: coarsenedRef.current, filter });
    coarsenedRef.current = markersCoarsened(next, viewport.zoom);
    return next;
  }, [gyms, viewport, selectedSlug, filter]);

  const nearest = useMemo(() => {
    if (listed.length > 0 || gyms.length === 0) {
      return null;
    }
    const from = origin ?? viewport.center;
    const [closest] = sortByDistance(
      gyms.filter((gym) => gymMatchesFilter(gym, filter)),
      from,
    );
    return closest ? closest.gym : null;
  }, [listed.length, gyms, origin, viewport.center, filter]);

  // The search field raises the panel to full for typing. A town picked from
  // its list goes back to the height the panel had before, peek raised to half;
  // a gym lands at half (verdict §10.1: a row tap never moves it).
  const beforeSearch = useRef<GymPanelDetent | null>(null);
  useEffect(() => {
    // Dragged off full after the field let go: that is the height to go back to.
    if (detent !== 'high') {
      beforeSearch.current = null;
    }
  }, [detent]);
  const searchPickDetent = useCallback((): GymPanelDetent => {
    const before = beforeSearch.current ?? detent;
    beforeSearch.current = null;
    return panelAfterSearchPick(before);
  }, [detent]);
  const gymSearchPickDetent = useCallback((): GymPanelDetent => {
    beforeSearch.current = null;
    return PANEL_AFTER_SEARCH_GYM_PICK;
  }, []);

  // `searchPick`: a gym from the search list or Enter (`gymSearchPickDetent`).
  const select = useCallback(
    (gym: FinderGym, section: 'list' | 'map_pin', searchPick = false) => {
      const event = gymFinderGymPicked({ surface: SURFACE, section });
      track(event.name, event.properties);
      setSelectedSlug(gym.slug);
      const next = searchPick ? { detent: gymSearchPickDetent(), nudge: false } : panelAfterPick(section, detent);
      if (searchPick) {
        panelRef.current?.snapTo(next.detent);
      } else if (next.nudge) {
        panelRef.current?.ensureVisible();
      }
      flyTo(gym, Math.max(viewport.zoom, NEAR_ZOOM), next.detent);
    },
    [flyTo, viewport.zoom, detent, gymSearchPickDetent],
  );
  const onPressRow = useCallback(
    (slug: string) => {
      const gym = bySlug.get(slug);
      if (gym) {
        select(gym, 'list');
      }
    },
    [bySlug, select],
  );
  const onPressInRow = useCallback((slug: string) => prefetchGymCard(queryClient, slug), [queryClient]);
  const onPinPress = useCallback(
    (id: string) => {
      const slug = slugFromMarkerId(id);
      const gym = slug ? bySlug.get(slug) : undefined;
      if (gym) {
        prefetchGymCard(queryClient, gym.slug);
        setSameSpot(null);
        select(gym, 'map_pin');
        return;
      }
      const cluster = markers.find((marker) => marker.id === id);
      if (cluster?.kind !== 'cluster') {
        return;
      }
      const expansion = clusterExpansion(cluster, {
        zoom: viewport.zoom,
        viewport: camera.mapSize,
        insets: camera.insetsForTarget,
      });
      if (expansion.kind === 'zoom') {
        // flyTo offsets for the panel itself: from the bare middle, so it happens once.
        setSameSpot(null);
        flyTo(expansion.target, expansion.camera.zoom);
      } else {
        // They share one spot, so no zoom separates them: the panel lists just them.
        setSelectedSlug(null);
        setSameSpot(expansion.members);
        panelRef.current?.ensureVisible();
      }
    },
    [bySlug, markers, queryClient, select, viewport.zoom, camera.mapSize, camera.insetsForTarget, flyTo],
  );
  const closeCard = useCallback(() => setSelectedSlug(null), []);
  const closeSameSpot = useCallback(() => setSameSpot(null), []);
  // A new search leaves the open card and a same-spot list, so the panel can
  // show what the search found or why it found nothing (as on the web, #8993).
  const startSearch = useCallback(() => {
    setSelectedSlug(null);
    setSameSpot(null);
  }, []);

  // ⌖: fly to you; ask first when we may; when location is off the prompt in the list says how to turn it on.
  const pendingLocate = useRef(false);
  const onLocate = useCallback(() => {
    const event = gymFinderLocateTapped(SURFACE);
    track(event.name, event.properties);
    setSameSpot(null);
    if (deviceOrigin) {
      flyTo(deviceOrigin, Math.max(viewport.zoom, NEAR_ZOOM));
      return;
    }
    setSelectedSlug(null);
    panelRef.current?.ensureVisible();
    if (location.permission !== 'blocked') {
      pendingLocate.current = true;
      void location.request();
    }
  }, [deviceOrigin, flyTo, viewport.zoom, location]);
  useEffect(() => {
    if (pendingLocate.current && deviceOrigin) {
      pendingLocate.current = false;
      flyTo(deviceOrigin, NEAR_ZOOM);
    }
  }, [deviceOrigin, flyTo]);

  const goToNearest = useCallback(() => {
    if (nearest) {
      setSameSpot(null);
      flyTo(nearest, NEAR_ZOOM);
    }
  }, [nearest, flyTo]);

  // A search pick leaves a same-spot list: the pick is somewhere else. A gym
  // lands at half; a town goes back to the height before the search (peek to half).
  const openSearchGym = useCallback(
    (gym: FinderGym) => {
      setSameSpot(null);
      select(gym, 'list', true);
    },
    [select],
  );
  const openSearchPlace = useCallback(
    (place: LatLng) => {
      setPlaceOrigin(place);
      setSelectedSlug(null);
      setSameSpot(null);
      const target = searchPickDetent();
      panelRef.current?.snapTo(target);
      panelRef.current?.scrollToTop();
      flyTo(place, NEAR_ZOOM, target);
    },
    [flyTo, searchPickDetent],
  );
  const clearPlace = useCallback(() => setPlaceOrigin(null), []);
  const search = useGymMapSearch({
    snapshot,
    gyms,
    origin: origin ?? viewport.center,
    online,
    includeHomeWalls: showHomeWalls,
    onOpenGym: openSearchGym,
    onOpenPlace: openSearchPlace,
    onClearPlace: clearPlace,
    onType: startSearch,
  });
  const { setFocused } = search;
  const onSearchFocus = useCallback(
    (focused: boolean) => {
      setFocused(focused);
      if (focused) {
        beforeSearch.current ??= detent;
        panelRef.current?.snapTo('high');
      }
    },
    [setFocused, detent],
  );

  // Only while the read stands in for the snapshot: "zoom in" where it never looked.
  const reach = !snapshot && fallbackActive ? fallbackCoverage(viewport, lastRead) : null;
  const resolved = resolveFinderState({
    snapshotStatus: snapshotStatusOf(snapshotState, {
      hasData: fallbackData !== undefined || (reach?.zoomedOut === true && online),
      failed: fallbackQuery.isError,
    }),
    online,
    cachedAt: snapshot ? cachedAtOf(snapshotState.updatedAt, snapshot.generatedAt) : null,
    permission: finderPermission(location),
    zoom: viewport.zoom,
    inView,
    matched: listed.length,
    // The typed search, focused or not: empty once a pick stands in the field.
    query: search.query,
    suggestions: search.suggestions.length,
    placesStatus: search.query ? search.placesStatus : 'idle',
    nearest: nearest
      ? {
          name: nearest.name,
          distance: deriveGymRowModel(nearest, { ...context, origin: origin ?? viewport.center }).distance,
        }
      : null,
    fallbackTotal: reach?.total,
    locale: copy.locale,
  });
  const state = reach ? stateWithinFallbackReach(resolved, reach) : resolved;
  const listsRows = state.key === 'area' || state.key === 'truncated';
  // A same-spot list shows the gyms the filters let through, like the pins;
  // it closes once a filter leaves none of them.
  const sameSpotMatching = useMemo(
    () => (sameSpot ? sameSpot.filter((gym) => gymMatchesFilter(gym, filter)) : null),
    [sameSpot, filter],
  );
  const sameSpotShown = sameSpotMatching && sameSpotMatching.length > 0 ? sameSpotMatching : null;
  if (sameSpot && !sameSpotShown) {
    setSameSpot(null);
  }
  const rows = useMemo(() => {
    if (sameSpotShown) {
      return sortByDistance(sameSpotShown, origin ?? sameSpotShown[0]).map(({ gym }) =>
        deriveGymRowModel(gym, context),
      );
    }
    return listsRows ? listed.slice(0, MAX_LISTED_IN_VIEW).map(({ gym }) => deriveGymRowModel(gym, context)) : [];
  }, [sameSpotShown, origin, listsRows, listed, context]);
  const yourGyms = useMemo(() => gyms.filter((gym) => gym.origin === 'mine'), [gyms]);
  const { refetch: refetchFallback } = fallbackQuery;
  const retryFallback = useCallback(() => void refetchFallback(), [refetchFallback]);
  // "Search all listings": the server's answers take the rows' place, and a row opens the gym's page.
  const allListings = useAllListings({ query: search.query, snapshot, context, openGymPage: picks.openGymPage });
  const listingsShown = allListings.status !== 'off';

  return {
    picks,
    copy,
    camera,
    panelRef,
    setDetent,
    location,
    snapshotState,
    state,
    rows: listingsShown ? allListings.rows : rows,
    allListings,
    /** Set while the panel lists a same-spot cluster's gyms instead of the area's. */
    sameSpotCount: sameSpotShown ? sameSpotShown.length : null,
    closeSameSpot,
    markers,
    selectedGym: selectedSlug ? (bySlug.get(selectedSlug) ?? null) : null,
    selectedSlug,
    context,
    search,
    onSearchFocus,
    filter,
    filterActions,
    gymsInView,
    yourGyms,
    userLocation: useMemo(
      () => (deviceOrigin ? { latitude: deviceOrigin.lat, longitude: deviceOrigin.lng } : null),
      [deviceOrigin],
    ),
    mapAvailable,
    onMapUnavailable: useCallback(() => setMapAvailable(false), []),
    onPressRow: listingsShown ? allListings.openRow : onPressRow,
    // A listing row may have no pin and opens the gym's page: nothing to prefetch for the card.
    onPressInRow: listingsShown ? NO_PREFETCH : onPressInRow,
    onPinPress,
    closeCard,
    onLocate,
    goToNearest,
    retry: snapshotState.status === 'failed' ? retryFallback : snapshotState.retry,
  };
}

export type GymMapScreenModel = ReturnType<typeof useGymMapScreen>;
