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
import { GYM_MAP_PANEL_GEOMETRY } from './gym-map-panel-steps';

/** The whole world, until there is somewhere better to open. */
const WORLD: MapCamera = { latitude: 25, longitude: 0, zoom: 2 };
/** Near you: a few kilometres across. */
export const NEAR_ZOOM = 12;
/** A settle this soon after our own fly is that fly landing (Android adds its 300 ms wait). */
const FLY_SETTLE_MS = 1500;
/** Room under the safe area for ✕ and ⌖. */
export const MAP_CONTROLS_HEIGHT = 60;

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
  // At full the panel covers nearly all of the map: aim as if at half.
  const coveredBottom =
    detent === 'low' ? 0 : height * GYM_MAP_PANEL_GEOMETRY.mediumFraction - GYM_MAP_PANEL_GEOMETRY.lowVisible;
  const insetsForTarget = useMemo<ViewportInsets>(
    () => ({ top: insets.top + MAP_CONTROLS_HEIGHT, bottom: Math.max(0, coveredBottom) }),
    [insets.top, coveredBottom],
  );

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

  /** Fly so `target` sits in the visible middle; the list and pins follow at once. */
  const flyTo = useCallback(
    (target: LatLng, zoom: number) => {
      const center = cameraCenterFor(target, zoom, insetsForTarget);
      flewAt.current = Date.now();
      canvasRef.current?.setCamera({ latitude: center.lat, longitude: center.lng, zoom });
      setViewport(viewportForCamera(center, zoom, mapSize));
    },
    [insetsForTarget, mapSize],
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
