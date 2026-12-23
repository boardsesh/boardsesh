'use client';

import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import AddOutlined from '@mui/icons-material/AddOutlined';
import RemoveOutlined from '@mui/icons-material/RemoveOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import MyLocationOutlined from '@mui/icons-material/MyLocationOutlined';
import LocationDisabledOutlined from '@mui/icons-material/LocationDisabledOutlined';
import type * as LeafletNamespace from 'leaflet';
import { mapPinPalette } from '@boardsesh/velvet-tokens';
import type { CameraTarget, ClusterMarker, FinderGym, LatLng, MapBounds, ViewportSize } from '@boardsesh/gym-finder';
import { attachDirectoryBasemap } from '../gym-directory-basemap';
import { wrapViewBounds } from './map-bounds';
import { createMapMoveSource } from './map-move-source';
import { useFinderMarkers } from './use-finder-markers';
import styles from './finder-map.module.css';

export type MapView = { bounds: MapBounds; zoom: number; center: LatLng };

export type FinderMapHandle = {
  /** Move the camera. `animate` flies; otherwise it jumps. */
  moveTo: (camera: CameraTarget, animate?: boolean) => void;
  size: () => ViewportSize;
  view: () => MapView | null;
};

export type FinderMapLabels = {
  region: string;
  zoomIn: string;
  zoomOut: string;
  locate: string;
  /** The phone's ⓘ button that opens the map credits. */
  credits: string;
  cluster: (count: number) => string;
};

type FinderMapProps = {
  pins: readonly FinderGym[];
  selectedSlug: string | null;
  hoveredSlug: string | null;
  userLocation: LatLng | null;
  locationDenied: boolean;
  initialCamera: CameraTarget;
  labels: FinderMapLabels;
  /**
   * The camera came to rest (300 ms after the last move). `byUser`: a drag, a
   * pinch, a wheel or a zoom button moved it and no camera move followed;
   * `view` is then where that move ended, read at its end.
   */
  onViewSettled: (view: MapView, byUser: boolean) => void;
  /**
   * The climber started moving the map: a drag, or a zoom the page did not
   * start (wheel, pinch, zoom buttons, keys). Fires at once, not at the
   * settle, so a location fix landing mid-gesture cannot fly the map away.
   */
  onUserMoveStart?: () => void;
  onPinSelect: (gym: FinderGym) => void;
  onClusterSelect: (cluster: ClusterMarker<FinderGym>) => void;
  onLocate: () => void;
  handleRef: React.Ref<FinderMapHandle>;
};

const SETTLE_MS = 300;
const MAX_ZOOM = 18;

function readView(map: LeafletNamespace.Map): MapView {
  const bounds = map.getBounds();
  const center = map.getCenter();
  return {
    bounds: wrapViewBounds({
      north: bounds.getNorth(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      west: bounds.getWest(),
    }),
    zoom: map.getZoom(),
    center: { lat: center.lat, lng: center.lng },
  };
}

/**
 * The full-viewport gym map: a Leaflet map on the directory's vector basemap,
 * with clustered board-letter pins (D1) and our own zoom and locate buttons.
 *
 * Leaflet loads at runtime, inside an effect, once the container has a size
 * (see `gym-directory-map.tsx` for why). Scroll-wheel zoom is on: the map is
 * the page. No popups: a pin opens the place card in the panel.
 */
/** The end of a climber's gesture on the map that is not a drag (see `map-move-source.ts`). */
const GESTURE_EVENTS = ['wheel', 'dblclick', 'keydown', 'touchend'] as const;

/**
 * On a phone the map credits open with the map, then fold into an ⓘ after five
 * seconds or the first touch, as the OSMF attribution guidelines allow; the ⓘ
 * opens them again. Desktop always shows them in full (`finder-map.module.css`).
 */
const CREDITS_OPEN_MS = 5_000;
const CREDITS_FOLD_EVENTS = ['pointerdown', 'wheel'] as const;

export default function FinderMap({
  pins,
  selectedSlug,
  hoveredSlug,
  userLocation,
  locationDenied,
  initialCamera,
  labels,
  onViewSettled,
  onUserMoveStart,
  onPinSelect,
  onClusterSelect,
  onLocate,
  handleRef,
}: FinderMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletNamespace.Map | null>(null);
  const [mapState, setMapState] = useState<{ map: LeafletNamespace.Map; leaflet: typeof LeafletNamespace } | null>(
    null,
  );
  const [view, setView] = useState<MapView | null>(null);
  const [darkMap, setDarkMap] = useState(true);
  const [creditsOpen, setCreditsOpen] = useState(true);
  const [moveSource] = useState(createMapMoveSource);
  const initialCameraRef = useRef(initialCamera);
  // Where the climber's own last move ended, until the camera settles. Read at
  // its `moveend`, since a camera move (your location) can start before the
  // settle, and dropped when one does: that settle is the page's.
  const userMoveEndRef = useRef<MapView | null>(null);
  const settledRef = useRef(onViewSettled);
  const userMoveStartRef = useRef(onUserMoveStart);
  useEffect(() => {
    settledRef.current = onViewSettled;
    userMoveStartRef.current = onUserMoveStart;
  }, [onViewSettled, onUserMoveStart]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return;
    }
    let disposed = false;
    let initialising = false;
    let disposeBasemap: (() => void) | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const markGesture = () => moveSource.gestured(performance.now());
    for (const type of GESTURE_EVENTS) {
      container.addEventListener(type, markGesture, { passive: true });
    }

    const initialise = () => {
      if (initialising || mapRef.current) {
        return;
      }
      initialising = true;
      void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([leaflet]) => {
        if (disposed || !containerRef.current || mapRef.current) {
          return;
        }
        const { center, zoom } = initialCameraRef.current;
        const map = leaflet.map(containerRef.current, {
          zoomControl: false,
          attributionControl: true,
          scrollWheelZoom: true,
          zoomAnimation: false,
          minZoom: 2,
          maxZoom: MAX_ZOOM,
          worldCopyJump: true,
          maxBounds: [
            [-85, -Infinity],
            [85, Infinity],
          ],
          maxBoundsViscosity: 1,
        });
        map.setView([center.lat, center.lng], zoom);
        disposeBasemap = attachDirectoryBasemap(map, leaflet, setDarkMap);
        map.on('dragstart', () => {
          moveSource.dragStarted();
          userMoveStartRef.current?.();
        });
        map.on('zoomstart', () => {
          if (!moveSource.pageMoving()) {
            userMoveStartRef.current?.();
          }
        });
        map.on('moveend', () => {
          // Leaflet's own follow-up inside one settle keeps the pan's view.
          if (moveSource.takeMoveEnd(performance.now())) {
            userMoveEndRef.current = readView(map);
          }
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            const settled = readView(map);
            const userView = userMoveEndRef.current;
            userMoveEndRef.current = null;
            setView(settled);
            settledRef.current(userView ?? settled, userView !== null);
          }, SETTLE_MS);
        });
        mapRef.current = map;
        setMapState({ map, leaflet });
        const first = readView(map);
        setView(first);
        settledRef.current(first, false);
      });
    };

    const observer = new ResizeObserver((entries) => {
      if (!entries.some((entry) => entry.contentRect.width > 0 && entry.contentRect.height > 0)) {
        return;
      }
      const map = mapRef.current;
      if (map) {
        // A rotation or resize is not the climber moving the map.
        moveSource.during(() => map.invalidateSize());
        return;
      }
      initialise();
    });
    observer.observe(container);

    return () => {
      disposed = true;
      clearTimeout(settleTimer);
      userMoveEndRef.current = null;
      for (const type of GESTURE_EVENTS) {
        container.removeEventListener(type, markGesture);
      }
      observer.disconnect();
      disposeBasemap?.();
      mapRef.current?.remove();
      mapRef.current = null;
      setMapState(null);
    };
  }, [moveSource]);

  useImperativeHandle(
    handleRef,
    () => ({
      moveTo: ({ center, zoom }, animate = false) => {
        userMoveEndRef.current = null;
        const map = mapRef.current;
        if (!map) {
          initialCameraRef.current = { center, zoom };
          return;
        }
        if (animate) {
          moveSource.startAnimated();
          map.flyTo([center.lat, center.lng], zoom, { duration: 0.6 });
        } else {
          moveSource.during(() => map.setView([center.lat, center.lng], zoom, { animate: false }));
        }
      },
      size: () => {
        const size = mapRef.current?.getSize();
        return { width: size?.x ?? 0, height: size?.y ?? 0 };
      },
      view: () => (mapRef.current ? readView(mapRef.current) : null),
    }),
    [moveSource],
  );

  const shownMap = mapState?.map ?? null;
  useEffect(() => {
    const container = containerRef.current;
    if (!shownMap || !container) {
      return;
    }
    const timer = setTimeout(() => setCreditsOpen(false), CREDITS_OPEN_MS);
    const fold = (event: Event) => {
      // A tap on a credit's link has to land before the credits fold away.
      if (event.target instanceof Element && event.target.closest('.leaflet-control-attribution')) {
        return;
      }
      setCreditsOpen(false);
    };
    for (const type of CREDITS_FOLD_EVENTS) {
      container.addEventListener(type, fold, { passive: true });
    }
    return () => {
      clearTimeout(timer);
      for (const type of CREDITS_FOLD_EVENTS) {
        container.removeEventListener(type, fold);
      }
    };
  }, [shownMap]);

  useFinderMarkers({
    map: shownMap,
    leaflet: mapState?.leaflet ?? null,
    view,
    pins,
    selectedSlug,
    hoveredSlug,
    userLocation,
    clusterLabel: labels.cluster,
    onPinSelect,
    onClusterSelect,
  });

  const palette = useMemo(() => {
    const scheme = darkMap ? 'darkMap' : 'lightMap';
    return {
      '--finder-pin-kilter': mapPinPalette.fills.kilter,
      '--finder-pin-tension': mapPinPalette.fills.tension,
      '--finder-pin-moonboard': mapPinPalette.fills.moonboard,
      '--finder-pin-other': mapPinPalette.fills.other,
      '--finder-pin-letters': mapPinPalette.letters.other,
      '--finder-pin-kilter-letters': mapPinPalette.letters.kilter,
      '--finder-pin-tension-letters': mapPinPalette.letters.tension,
      '--finder-pin-moonboard-letters': mapPinPalette.letters.moonboard,
      '--finder-pin-selected-letters': mapPinPalette.selectedLetters,
      '--finder-pin-ring': mapPinPalette.ring[scheme],
      '--finder-cluster-fill': mapPinPalette.cluster[scheme].fill,
      '--finder-cluster-ink': mapPinPalette.cluster[scheme].ink,
    };
  }, [darkMap]);

  const zoomBy = (delta: number) => {
    moveSource.gestured(performance.now());
    mapRef.current?.setZoom(mapRef.current.getZoom() + delta);
  };

  return (
    <Box className={styles.map} sx={palette} data-credits={creditsOpen ? 'open' : 'closed'}>
      <Box ref={containerRef} role="region" aria-label={labels.region} sx={{ position: 'absolute', inset: 0 }} />
      <IconButton
        className={styles.creditsToggle}
        aria-label={labels.credits}
        aria-expanded={creditsOpen}
        onClick={() => setCreditsOpen((open) => !open)}
      >
        <InfoOutlined fontSize="small" />
      </IconButton>
      <div className={styles.controls}>
        <div className={styles.controlGroup}>
          <IconButton
            aria-label={labels.zoomIn}
            onClick={() => zoomBy(1)}
            sx={{ borderRadius: 0, width: 44, height: 44 }}
          >
            <AddOutlined />
          </IconButton>
          <IconButton
            aria-label={labels.zoomOut}
            onClick={() => zoomBy(-1)}
            sx={{ borderRadius: 0, width: 44, height: 44 }}
          >
            <RemoveOutlined />
          </IconButton>
        </div>
        <div className={styles.controlGroup}>
          <IconButton aria-label={labels.locate} onClick={onLocate} sx={{ borderRadius: 0, width: 44, height: 44 }}>
            {locationDenied ? <LocationDisabledOutlined /> : <MyLocationOutlined />}
          </IconButton>
        </div>
      </div>
    </Box>
  );
}
