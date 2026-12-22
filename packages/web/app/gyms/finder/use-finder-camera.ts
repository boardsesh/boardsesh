'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  centerForVisibleRegion,
  clusterExpansion,
  fitBounds,
  regionViewport,
  type CameraTarget,
  type ClusterMarker,
  type DecodedGymSnapshot,
  type FinderGym,
  type LatLng,
} from '@boardsesh/gym-finder';
import { useGeolocation } from '@/app/hooks/use-geolocation';
import type { FinderFrameControls } from './finder-frame';
import type { FinderMapHandle, MapView } from './finder-map';
import { formatMapHash, parseMapHash } from './map-hash';

const WORLD: CameraTarget = { center: { lat: 25, lng: 0 }, zoom: 2 };
const PLACE_ZOOM = 11;
const NEAR_ME_ZOOM = 12;
const GYM_ZOOM = 13;
const SEARCHED_PLACE_ZOOM = 10;

/**
 * Who placed the camera. `country` and `location` are the page's own opening
 * views; only a gesture or a pick of the visitor's makes it `user`. A fix may
 * still replace `country`: the permission check is async, so the country view
 * can open before it reports a grant.
 */
type Owner = 'default' | 'country' | 'location' | 'url' | 'user';
export type FinderPermission = 'undetermined' | 'granted' | 'denied' | 'unavailable';

/** The browser's region ("GB" from "en-GB"), for where the map opens without location. */
function browserRegion(): string | null {
  try {
    return new Intl.Locale(navigator.languages?.[0] ?? navigator.language).region ?? null;
  } catch {
    return null;
  }
}

function finderPermission(permissionState: PermissionState | null): FinderPermission {
  if (typeof navigator !== 'undefined' && !navigator.geolocation) {
    return 'unavailable';
  }
  if (permissionState === 'granted' || permissionState === 'denied') {
    return permissionState;
  }
  return 'undetermined';
}

function writeHash(camera: CameraTarget) {
  const hash = formatMapHash(
    { zoom: camera.zoom, lat: camera.center.lat, lng: camera.center.lng },
    window.location.hash,
  );
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`);
}

/**
 * Where the camera goes, and who put it there. The opening view (verdict §4.2)
 * is the `#map=` hash, else the searched place on the URL, else near you when
 * location is already allowed, else your country's gyms, else the world. The
 * hash is written only after a pan or a pick, never from your location, so a
 * shared link never carries where you are.
 */
export function useFinderCamera({
  snapshot,
  searchedPlace,
  mapRef,
  frameRef,
}: {
  snapshot: DecodedGymSnapshot | null;
  searchedPlace: LatLng | null;
  mapRef: React.RefObject<FinderMapHandle | null>;
  frameRef: React.RefObject<FinderFrameControls | null>;
}) {
  const geo = useGeolocation();
  const owner = useRef<Owner>('default');
  const pendingLocate = useRef(false);
  const [view, setView] = useState<MapView | null>(null);
  const [locateTapped, setLocateTapped] = useState(false);

  const initialCamera = useMemo<CameraTarget>(() => {
    const fromHash = typeof window === 'undefined' ? null : parseMapHash(window.location.hash);
    if (fromHash) {
      owner.current = 'url';
      return { center: { lat: fromHash.lat, lng: fromHash.lng }, zoom: fromHash.zoom };
    }
    if (searchedPlace) {
      owner.current = 'url';
      return { center: searchedPlace, zoom: SEARCHED_PLACE_ZOOM };
    }
    return WORLD;
    // The opening view is read once; later URL changes are the map's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insets = useCallback(() => frameRef.current?.coveredInsets() ?? {}, [frameRef]);

  /** Centre `target` in the part of the map the panel leaves visible. */
  const moveTo = useCallback(
    (target: CameraTarget, { animate = true, share = false }: { animate?: boolean; share?: boolean } = {}) => {
      const camera = {
        center: centerForVisibleRegion({ target: target.center, zoom: target.zoom, insets: insets() }),
        zoom: target.zoom,
      };
      mapRef.current?.moveTo(camera, animate);
      if (share) {
        owner.current = 'user';
        writeHash(camera);
      }
    },
    [insets, mapRef],
  );

  const userLocation = useMemo<LatLng | null>(
    () => (geo.coordinates ? { lat: geo.coordinates.latitude, lng: geo.coordinates.longitude } : null),
    [geo.coordinates],
  );

  // Location already allowed: ask for a fix once, without a prompt.
  const { permissionState, refresh, requestPermission } = geo;
  const askedOnce = useRef(false);
  useEffect(() => {
    if (permissionState === 'granted' && !askedOnce.current) {
      askedOnce.current = true;
      void refresh();
    }
  }, [permissionState, refresh]);

  // A fix moves the camera if you asked for it, or if only the page placed it
  // yet: nothing, or your country while the permission check was still out.
  useEffect(() => {
    if (!userLocation) {
      return;
    }
    if (pendingLocate.current || owner.current === 'default' || owner.current === 'country') {
      owner.current = pendingLocate.current ? 'user' : 'location';
      pendingLocate.current = false;
      moveTo({ center: userLocation, zoom: NEAR_ME_ZOOM });
    }
  }, [userLocation, moveTo]);

  // No location and no URL view: open on the gyms in your country, once both
  // the gyms and the map (which loads Leaflet on its own clock) are there.
  // Allowed location waits for its fix, unless that fix failed (a timeout, no
  // position): `askedOnce` asks only once, so the map would stay on the world.
  const mapReady = view !== null;
  const fixFailed = geo.error !== null && geo.coordinates === null;
  useEffect(() => {
    if (!snapshot || !mapReady || owner.current !== 'default' || (permissionState === 'granted' && !fixFailed)) {
      return;
    }
    const bounds = regionViewport(snapshot, browserRegion());
    const size = mapRef.current?.size();
    if (!bounds || !size || size.width === 0) {
      return;
    }
    const fitted = fitBounds(bounds, size, { insets: insets(), padding: 32, maxZoom: 12 });
    owner.current = 'country';
    mapRef.current?.moveTo(fitted, false);
  }, [snapshot, mapReady, permissionState, fixFailed, insets, mapRef]);

  const onViewSettled = useCallback((settled: MapView, byUser: boolean) => {
    setView(settled);
    if (byUser) {
      owner.current = 'user';
      writeHash({ center: settled.center, zoom: Math.round(settled.zoom) });
    }
  }, []);

  const locate = useCallback(() => {
    setLocateTapped(true);
    if (userLocation) {
      moveTo({ center: userLocation, zoom: Math.max(NEAR_ME_ZOOM, view?.zoom ?? 0) });
      return;
    }
    pendingLocate.current = true;
    void requestPermission();
  }, [userLocation, moveTo, view, requestPermission]);

  /**
   * The view is the visitor's from now on, hash or not: they picked a gym
   * where the map already shows it (a pin), or started a pan or zoom. A fix
   * that lands later cannot fly the map away from it. Ownership claimed at the
   * settle would be 300 ms too late for a fix that lands mid-gesture.
   */
  const claimView = useCallback(() => {
    owner.current = 'user';
  }, []);

  /** The visitor picked a gym from search or the list: claim the view and go there. */
  const showGym = useCallback(
    (gym: FinderGym) => {
      claimView();
      moveTo({ center: gym, zoom: Math.max(GYM_ZOOM, Math.round(view?.zoom ?? 0)) });
    },
    [claimView, moveTo, view],
  );

  const showPlace = useCallback(
    (place: LatLng) => moveTo({ center: place, zoom: PLACE_ZOOM }, { share: true }),
    [moveTo],
  );

  /** A cluster tap: fly in, or hand back the members that share one spot. */
  const expandCluster = useCallback(
    (cluster: ClusterMarker<FinderGym>): FinderGym[] | null => {
      const size = mapRef.current?.size();
      if (!size || !view) {
        return null;
      }
      const expansion = clusterExpansion(cluster, { zoom: view.zoom, viewport: size, insets: insets(), maxZoom: 18 });
      if (expansion.kind === 'list') {
        return expansion.members;
      }
      owner.current = 'user';
      mapRef.current?.moveTo(expansion.camera, true);
      writeHash(expansion.camera);
      return null;
    },
    [insets, mapRef, view],
  );

  const permission = finderPermission(permissionState);

  return {
    initialCamera,
    view,
    onViewSettled,
    userLocation,
    permission,
    locateTapped,
    locate,
    allowLocation: locate,
    claimView,
    showGym,
    showPlace,
    expandCluster,
  };
}
