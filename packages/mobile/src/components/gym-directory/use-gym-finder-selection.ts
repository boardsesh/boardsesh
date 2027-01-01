// The gym the climber has open, and where the map looks.
//
// Selection: the selected pin and row, and the one expanded gym, whose boards
// and record are read for that gym only. What a pick does (activate a board,
// open a page, start a claim, close) comes from `useGymFinderPicks`.
// Camera: the map handle, flights to a chosen point (told to the data hook, so
// their settle is not read as a pan), whether the map can draw, and when it
// mounts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gymFinderGymPicked } from '@boardsesh/analytics';
import { useGym } from '../../lib/graphql/hooks';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';
import { movedEnough } from '../../lib/coords-moved-enough';
import type { Coords, DeviceLocation } from '../../lib/use-device-location';
import { track } from '../../lib/analytics';
import type { GymMapHandle } from './GymMap';
import { filterBoardsByChips, type FinderGym } from './gym-list-rows';
import type { GymFinderData } from './use-gym-finder-data';
import { useGymFinderPicks, type GymFinderRoute } from './use-gym-finder-picks';

/**
 * Every gym finder event says where it came from. Both shells are the gym map:
 * the board picker's opening events already tell a map opened from the picker
 * (`gym_finder_from_picker`) from one opened from Home.
 */
export const GYM_FINDER_SURFACE = 'gyms_map';

export type UseGymFinderSelectionOptions = {
  /** Bring the row with this key into view: a pin was tapped. */
  revealRow: (rowKey: string) => void;
  /** Lay out for the map before it has said whether it can draw. */
  mapAvailableOnOpen: boolean;
  route: GymFinderRoute;
  /** `coords` may be the phone's last position until the fix replaces it. */
  location: Pick<DeviceLocation, 'coords' | 'status'>;
  /** Open the map on the world now: the fix is still on its way. */
  openWithoutFix: boolean;
  data: Pick<
    GymFinderData,
    | 'center'
    | 'viewCenter'
    | 'gyms'
    | 'committedFilter'
    | 'expectCameraSettle'
    | 'holdView'
    | 'hasMovedCamera'
    | 'noteMapLoaded'
    | 'searchingEverywhere'
  >;
};

function gymCoords({ latitude, longitude }: FinderGym): Coords | null {
  return latitude != null && longitude != null ? { latitude, longitude } : null;
}

export function useGymFinderSelection({
  revealRow,
  mapAvailableOnOpen,
  route,
  location,
  openWithoutFix,
  data,
}: UseGymFinderSelectionOptions) {
  const {
    center,
    viewCenter,
    gyms,
    committedFilter,
    expectCameraSettle,
    holdView,
    hasMovedCamera,
    noteMapLoaded,
    searchingEverywhere,
  } = data;
  const picks = useGymFinderPicks(route);

  const [expandedGymUuid, setExpandedGymUuid] = useState<string | null>(null);
  const expandedGymUuidRef = useRef(expandedGymUuid);
  expandedGymUuidRef.current = expandedGymUuid;
  // The selected gym mirrors the map pin and drives the row accent. Set by a
  // row tap (→ recenter the map) or a pin tap (→ scroll the row into view).
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // When the native map can't render at all, lay out as a list-only surface.
  const [mapAvailable, setMapAvailable] = useState(mapAvailableOnOpen);
  const [mapAttempt, setMapAttempt] = useState(0);
  const mapRef = useRef<GymMapHandle>(null);

  // The expanded gym's own linked boards, and its full record (who may claim or
  // edit it, its website): read for that one gym, never for the whole page.
  // A failed roster counts as settled, so the row never spins forever.
  const { data: gymRoster, isPending: gymRosterPending } = useGymBoards(expandedGymUuid);
  const { data: expandedGymDetail } = useGym(expandedGymUuid);
  const expandedGymRosterPending = expandedGymUuid != null && gymRosterPending;
  const expandedGymRoster = useMemo(
    () => (gymRoster ? filterBoardsByChips(gymRoster, committedFilter) : undefined),
    [gymRoster, committedFilter],
  );

  // Fly to a point we chose and tell the data hook, so its settle is ignored.
  const moveCameraTo = useCallback(
    (coords: Coords) => {
      expectCameraSettle(coords);
      mapRef.current?.setCenter(coords);
    },
    [expectCameraSettle],
  );
  // Out to the whole world: nowhere a settle could be told from a pan.
  const showWorld = useCallback(() => {
    expectCameraSettle(null);
    mapRef.current?.showWorld();
  }, [expectCameraSettle]);
  const clearSelection = useCallback(() => {
    setExpandedGymUuid(null);
    setSelectedId(null);
  }, []);
  /** Open this gym's row and select its pin, as a search pick does. */
  const openGym = useCallback((gymUuid: string) => {
    setExpandedGymUuid(gymUuid);
    setSelectedId(gymUuid);
  }, []);

  // Tap a gym row: toggle its boards, select it, and recenter the map on it
  // (no-op when the map is blank: the row just expands).
  const onPressGym = useCallback(
    (gym: FinderGym) => {
      // Opening a gym is choosing it; folding it away again is not.
      if (expandedGymUuidRef.current !== gym.uuid) {
        const event = gymFinderGymPicked({ surface: GYM_FINDER_SURFACE, section: 'list' });
        track(event.name, event.properties);
      }
      setExpandedGymUuid((previous) => (previous === gym.uuid ? null : gym.uuid));
      setSelectedId(gym.uuid);
      holdView(gymCoords(gym));
      if (gym.latitude != null && gym.longitude != null) {
        moveCameraTo({ latitude: gym.latitude, longitude: gym.longitude });
      }
    },
    [holdView, moveCameraTo],
  );

  // Latest gyms for the pin handler without rebuilding it (and re-rendering the
  // map) on every refetch.
  const gymsRef = useRef(gyms);
  gymsRef.current = gyms;
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  // Tap a pin: select it, bring its row into view and open it. Pure map→list
  // polish: every selection is also reachable by scrolling the list.
  const onMarkerPress = useCallback(
    (id: string) => {
      setSelectedId(id);
      const pickedGym = gymsRef.current.find((gym) => gym.uuid === id);
      const isGym = pickedGym !== undefined;
      holdView(pickedGym && gymCoords(pickedGym));
      if (isGym && expandedGymUuidRef.current !== id) {
        const event = gymFinderGymPicked({ surface: GYM_FINDER_SURFACE, section: 'map_pin' });
        track(event.name, event.properties);
      }
      if (isGym) {
        setExpandedGymUuid(id);
        revealRowRef.current(`gym:${id}`);
      }
    },
    [holdView],
  );

  const handleMapUnavailable = useCallback(() => setMapAvailable(false), []);
  const handleMapReady = useCallback(() => {
    noteMapLoaded();
    setMapAvailable(true);
  }, [noteMapLoaded]);
  const retryMap = useCallback(() => {
    setMapAvailable(true);
    setMapAttempt((attempt) => attempt + 1);
  }, []);

  // The map mounts once there is somewhere to look: a position, a city, or none
  // coming soon (location off, or a slow fix: it opens on the whole world). Once up it stays up, so
  // dropping a city flies the camera instead of tearing the map down.
  const locationOff = location.status === 'denied' || location.status === 'unavailable';
  const [mapMounted, setMapMounted] = useState(false);
  const showMap = mapMounted || center !== null || locationOff || openWithoutFix;
  // The map flies to the climber when a position arrives after it opened, or a
  // fix lands far from the one it opened on, unless a search, a pan or a picked
  // gym has chosen a view by then.
  const cameraOriginRef = useRef<Coords | null>(null);
  const viewChosenRef = useRef(false);
  viewChosenRef.current = viewCenter !== null || selectedId !== null || searchingEverywhere;
  useEffect(() => {
    if (!showMap || mapMounted) {
      return;
    }
    cameraOriginRef.current = location.coords;
    setMapMounted(true);
  }, [showMap, mapMounted, location.coords]);
  useEffect(() => {
    const cameraOrigin = cameraOriginRef.current;
    if (!location.coords || (cameraOrigin && !movedEnough(location.coords, cameraOrigin))) {
      return;
    }
    cameraOriginRef.current = location.coords;
    if (!viewChosenRef.current && !hasMovedCamera()) {
      moveCameraTo(location.coords);
    }
  }, [location.coords, moveCameraTo, hasMovedCamera]);

  return useMemo(
    () => ({
      ...picks,
      expandedGymUuid,
      expandedGymRoster,
      expandedGymRosterPending,
      expandedGymDetail: expandedGymDetail ?? null,
      selectedId,
      mapRef,
      showMap,
      mapAvailable,
      mapAttempt,
      handleMapUnavailable,
      handleMapReady,
      retryMap,
      moveCameraTo,
      showWorld,
      clearSelection,
      openGym,
      onPressGym,
      onMarkerPress,
    }),
    [
      picks,
      expandedGymUuid,
      expandedGymRoster,
      expandedGymRosterPending,
      expandedGymDetail,
      selectedId,
      showMap,
      mapAvailable,
      mapAttempt,
      handleMapUnavailable,
      handleMapReady,
      retryMap,
      moveCameraTo,
      showWorld,
      clearSelection,
      openGym,
      onPressGym,
      onMarkerPress,
    ],
  );
}

export type GymFinderSelection = ReturnType<typeof useGymFinderSelection>;
