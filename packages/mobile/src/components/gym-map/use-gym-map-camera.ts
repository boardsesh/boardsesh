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
import { movedEnough } from '../../lib/coords-moved-enough';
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
  ready = true,
  start = null,
}: {
  snapshot: DecodedGymSnapshot | null;
  deviceOrigin: LatLng | null;
  detent: GymPanelDetent;
  /** False while the device's last position may still arrive: the map opens once, where it should. */
  ready?: boolean;
  /**
   * A view handed over by another map (the picker card's Expand): the map
   * opens there and stays, as if the climber had put it there, until ⌖.
   */
  start?: MapCamera | null;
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

  // Null until `ready`: the canvas mounts with it, so the map never shows a view it then leaves.
  const [initialCamera, setInitialCamera] = useState<MapCamera | null>(
    () => start ?? (ready ? openingCamera(snapshot, deviceOrigin, mapSize) : null),
  );
  const [viewport, setViewport] = useState<MapViewport>(() => {
    const camera = initialCamera ?? openingCamera(snapshot, null, mapSize);
    return viewportForCamera({ lat: camera.latitude, lng: camera.longitude }, camera.zoom, mapSize);
  });
  const opened = useRef(start !== null);
  const openedOnData = useRef(start !== null);
  /** Where a near view was centred on you, or null while the map hasn't been near you. */
  const nearFrom = useRef<LatLng | null>(null);
  /**
   * The climber has panned, or asked for somewhere (a pick, a tap, ⌖, a
   * search): the map no longer recentres itself on a late fix or snapshot.
   */
  const userMoved = useRef(start !== null);
  /** Where the climber's last request sent the camera, for an opening that comes after it. */
  const requested = useRef<MapCamera | null>(null);
  // The settle our own fly causes is not the climber moving the map.
  const flewAt = useRef(0);

  useEffect(() => {
    if (!ready || opened.current) {
      return;
    }
    opened.current = true;
    openedOnData.current = snapshot !== null || deviceOrigin !== null;
    nearFrom.current = deviceOrigin;
    // The map's own first report, as it lays out the opening camera, counts as our fly.
    flewAt.current = Date.now();
    if (!initialCamera) {
      const camera = requested.current ?? openingCamera(snapshot, deviceOrigin, mapSize);
      setInitialCamera(camera);
      setViewport(viewportForCamera({ lat: camera.latitude, lng: camera.longitude }, camera.zoom, mapSize));
    }
  }, [ready, initialCamera, snapshot, deviceOrigin, mapSize]);

  /**
   * Aim so `target` sits in the visible middle; the list and pins follow at
   * once. `panel` is the height the panel will have when the fly lands (a pin
   * tap at peek raises it to half), the current one by default.
   */
  const aim = useCallback(
    (target: LatLng, zoom: number, panel?: GymPanelDetent): MapCamera => {
      const center = cameraCenterFor(target, zoom, panel ? insetsFor(panel) : insetsForTarget);
      const camera = { latitude: center.lat, longitude: center.lng, zoom };
      flewAt.current = Date.now();
      canvasRef.current?.setCamera(camera);
      setViewport(viewportForCamera(center, zoom, mapSize));
      return camera;
    },
    [insetsFor, insetsForTarget, mapSize],
  );

  /**
   * The climber's flight: a search pick, a pin, row or cluster tap, ⌖, Go
   * there. Same as `aim`, and from then on the map stops recentring itself:
   * a location fix or first snapshot that lands later never takes the view
   * back from what they asked for. Only the opening flights below use `aim`.
   */
  const flyTo = useCallback(
    (target: LatLng, zoom: number, panel?: GymPanelDetent) => {
      userMoved.current = true;
      requested.current = aim(target, zoom, panel);
    },
    [aim],
  );

  // The opening flights: a location fix, a fresh fix far from the last-known
  // one the map opened on, or the first snapshot after an open on the world.
  // Go there, unless the climber has already moved the map or asked for a place.
  useEffect(() => {
    if (!opened.current || userMoved.current) {
      return;
    }
    const near = nearFrom.current;
    if (deviceOrigin && (!near || movedEnough(coordsOf(deviceOrigin), coordsOf(near)))) {
      nearFrom.current = deviceOrigin;
      openedOnData.current = true;
      aim(deviceOrigin, NEAR_ZOOM);
      return;
    }
    if (snapshot && !openedOnData.current) {
      openedOnData.current = true;
      const camera = openingCamera(snapshot, null, mapSize);
      if (camera !== WORLD) {
        aim({ lat: camera.latitude, lng: camera.longitude }, camera.zoom);
      }
    }
  }, [deviceOrigin, snapshot, aim, mapSize]);

  const onSettle = useCallback((next: MapViewport) => {
    if (Date.now() - flewAt.current > FLY_SETTLE_MS) {
      userMoved.current = true;
    }
    setViewport(next);
  }, []);

  return { canvasRef, initialCamera, viewport, onSettle, flyTo, mapSize, insetsForTarget };
}

const coordsOf = ({ lat, lng }: LatLng) => ({ latitude: lat, longitude: lng });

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
