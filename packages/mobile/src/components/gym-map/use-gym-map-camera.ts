import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getLocales } from 'expo-localization';
import {
  fitBounds,
  regionViewport,
  type DecodedGymSnapshot,
  type LatLng,
  type ViewportInsets,
} from '@boardsesh/gym-finder';
import type { GymPanelDetent } from '../gym-directory/use-gym-panel-gesture';
import { cameraCenterFor, viewportForCamera, type MapViewport } from '../../lib/gym-map/map-viewport';
import type { GymMapCanvasHandle, MapCamera } from './GymMapCanvas';
import { GYM_MAP_PANEL_GEOMETRY, MAP_CONTROLS_HEIGHT } from './gym-map-panel-steps';

/** The whole world, until there is somewhere better to open. */
const WORLD: MapCamera = { latitude: 25, longitude: 0, zoom: 2 };
/** Near you: a few kilometres across. */
export const NEAR_ZOOM = 12;
/** A settle this soon after our own fly is that fly landing (Android adds its 300 ms wait). */
const FLY_SETTLE_MS = 1500;

/**
 * The camera of the full-screen map: where it opens, and flying so a target
 * sits in the middle of the map you can see (verdict §1). The map frame ends
 * at the panel's peek line, so Apple's Maps and Legal marks stay visible; the
 * panel above that line covers the rest.
 */
export function useGymMapCamera({
  snapshot,
  deviceOrigin,
  detent,
}: {
  snapshot: DecodedGymSnapshot | null;
  deviceOrigin: LatLng | null;
  detent: GymPanelDetent;
}) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const canvasRef = useRef<GymMapCanvasHandle>(null);
  const mapSize = useMemo(() => ({ width, height: height - GYM_MAP_PANEL_GEOMETRY.lowVisible }), [width, height]);
  const insetsFor = useCallback(
    (panel: GymPanelDetent) => mapInsetsForPanel(panel, { safeTop: insets.top, windowHeight: height }),
    [insets.top, height],
  );
  const insetsForTarget = useMemo(() => insetsFor(detent), [insetsFor, detent]);

  const [initialCamera] = useState<MapCamera>(() => openingCamera(snapshot, deviceOrigin, mapSize));
  const [viewport, setViewport] = useState<MapViewport>(() =>
    viewportForCamera({ lat: initialCamera.latitude, lng: initialCamera.longitude }, initialCamera.zoom, mapSize),
  );
  const openedNear = useRef(deviceOrigin !== null);
  const openedOnData = useRef(snapshot !== null || deviceOrigin !== null);
  const userMoved = useRef(false);
  // The settle our own fly causes is not the climber moving the map.
  const flewAt = useRef(0);
  // The map's own first report, as it lays out the opening camera, counts too.
  useEffect(() => {
    flewAt.current = Date.now();
  }, []);

  /**
   * Fly so `target` sits in the visible middle; the list and pins follow at
   * once. `panel` is the height the panel will have when the fly lands (a pin
   * tap at peek raises it to half), the current one by default.
   */
  const flyTo = useCallback(
    (target: LatLng, zoom: number, panel?: GymPanelDetent) => {
      const center = cameraCenterFor(target, zoom, panel ? insetsFor(panel) : insetsForTarget);
      flewAt.current = Date.now();
      canvasRef.current?.setCamera({ latitude: center.lat, longitude: center.lng, zoom });
      setViewport(viewportForCamera(center, zoom, mapSize));
    },
    [insetsFor, insetsForTarget, mapSize],
  );

  // A location fix or the first snapshot after an open on the world: go there
  // once, unless the climber has already moved the map.
  useEffect(() => {
    if (userMoved.current) {
      return;
    }
    if (deviceOrigin && !openedNear.current) {
      openedNear.current = true;
      openedOnData.current = true;
      flyTo(deviceOrigin, NEAR_ZOOM);
      return;
    }
    if (snapshot && !openedOnData.current) {
      openedOnData.current = true;
      const camera = openingCamera(snapshot, null, mapSize);
      if (camera !== WORLD) {
        flyTo({ lat: camera.latitude, lng: camera.longitude }, camera.zoom);
      }
    }
  }, [deviceOrigin, snapshot, flyTo, mapSize]);

  const onSettle = useCallback((next: MapViewport) => {
    if (Date.now() - flewAt.current > FLY_SETTLE_MS) {
      userMoved.current = true;
    }
    setViewport(next);
  }, []);

  return { canvasRef, initialCamera, viewport, onSettle, flyTo, mapSize, insetsForTarget };
}

/**
 * What covers the map frame: ✕ and ⌖ under the safe area, and the panel above
 * its peek line (the frame already ends there). At full the panel covers
 * nearly all of the map, so the camera aims as if at half.
 */
export function mapInsetsForPanel(
  panel: GymPanelDetent,
  { safeTop, windowHeight }: { safeTop: number; windowHeight: number },
): ViewportInsets {
  const coveredBottom =
    panel === 'low' ? 0 : windowHeight * GYM_MAP_PANEL_GEOMETRY.mediumFraction - GYM_MAP_PANEL_GEOMETRY.lowVisible;
  return { top: safeTop + MAP_CONTROLS_HEIGHT, bottom: Math.max(0, coveredBottom) };
}

/**
 * Verdict §4.2's opening view: near you with location allowed; else the
 * snapshot's gyms in the device's country; else the world.
 */
function openingCamera(
  snapshot: DecodedGymSnapshot | null,
  deviceOrigin: LatLng | null,
  mapSize: { width: number; height: number },
): MapCamera {
  if (deviceOrigin) {
    return { latitude: deviceOrigin.lat, longitude: deviceOrigin.lng, zoom: NEAR_ZOOM };
  }
  const region = snapshot ? regionViewport(snapshot, getLocales()[0]?.regionCode) : null;
  if (!region) {
    return WORLD;
  }
  const camera = fitBounds(region, mapSize, { maxZoom: NEAR_ZOOM });
  return { latitude: camera.center.lat, longitude: camera.center.lng, zoom: camera.zoom };
}
