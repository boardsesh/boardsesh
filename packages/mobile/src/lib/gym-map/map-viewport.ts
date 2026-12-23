import {
  absorbNearbyPins,
  centerForVisibleRegion,
  clusterPins,
  gymMatchesFilter,
  gymsInBounds,
  MAX_MAP_MARKERS,
  projectToWorld,
  sortByDistance,
  unprojectFromWorld,
  type FinderGym,
  type GymFinderFilter,
  type LatLng,
  type MapBounds,
  type MapMarker,
  type ViewportInsets,
  type ViewportSize,
  type WithDistance,
} from '@boardsesh/gym-finder';

/** Where the camera settled, in the shared package's terms. */
export type MapViewport = {
  center: LatLng;
  zoom: number;
  bounds: MapBounds;
};

/** expo-maps' `onCameraMove` payload, the parts the viewport needs. */
export type CameraMove = {
  coordinates: { latitude?: number; longitude?: number };
  zoom?: number;
  latitudeDelta?: number;
  longitudeDelta?: number;
};

/** Android sends `onCameraMove` every frame of a pan; the list waits this long after the last. iOS sends it on settle. */
export const CAMERA_SETTLE_MS = 300;

/** The settled camera as bounds and zoom, or null while the payload is incomplete. */
export function viewportFromCamera(event: CameraMove): MapViewport | null {
  const { latitude, longitude } = event.coordinates;
  const { zoom, latitudeDelta, longitudeDelta } = event;
  if (latitude == null || longitude == null || zoom == null || !latitudeDelta || !longitudeDelta) {
    return null;
  }
  const halfLat = latitudeDelta / 2;
  // A view a whole world wide shows every longitude. Wrapping its edges would
  // make west equal east and empty the list, so it spans -180..180 instead.
  const wholeWorld = longitudeDelta >= 360;
  const halfLng = longitudeDelta / 2;
  let west = wholeWorld ? -180 : longitude - halfLng;
  let east = wholeWorld ? 180 : longitude + halfLng;
  if (west < -180) {
    west += 360;
  }
  if (east > 180) {
    east -= 360;
  }
  return {
    center: { lat: latitude, lng: longitude },
    zoom,
    bounds: {
      north: Math.min(85, latitude + halfLat),
      south: Math.max(-85, latitude - halfLat),
      east,
      west,
    },
  };
}

/**
 * The view a camera will show on a map of `size`, before the map reports it:
 * the list and pins follow a fly at once instead of waiting for the settle.
 */
export function viewportForCamera(center: LatLng, zoom: number, size: ViewportSize): MapViewport {
  const world = projectToWorld(center, zoom);
  const northWest = unprojectFromWorld({ x: world.x - size.width / 2, y: world.y - size.height / 2 }, zoom);
  const southEast = unprojectFromWorld({ x: world.x + size.width / 2, y: world.y + size.height / 2 }, zoom);
  const wrap = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;
  const wide = size.width / 256 / 2 ** zoom >= 1;
  return {
    center,
    zoom,
    bounds: {
      north: Math.min(85, northWest.lat),
      south: Math.max(-85, southEast.lat),
      west: wide ? -180 : wrap(northWest.lng),
      east: wide ? 180 : wrap(southEast.lng),
    },
  };
}

const NO_FILTER: GymFinderFilter = {};

/**
 * The gyms the list shows for this view: inside it and matching the filter
 * (home walls others listed stay out unless "Show home walls" is on), closest
 * first from `origin` (your location, else the view's centre).
 */
export function gymsForList(
  gyms: readonly FinderGym[],
  viewport: MapViewport,
  origin: LatLng | null,
  filter: GymFinderFilter = NO_FILTER,
): WithDistance<FinderGym>[] {
  const inView = gymsInBounds(gyms, viewport.bounds).filter((gym) => gymMatchesFilter(gym, filter));
  return sortByDistance(inView, origin ?? viewport.center);
}

/**
 * Fewer markers once a settle had to coarsen the grid: a view that only just
 * fits at 150 doesn't flip between two groupings as you nudge it.
 */
export const MARKER_CAP_AFTER_COARSEN = 120;

const slugOf = (gym: FinderGym) => gym.slug;

export function mapMarkers(
  gyms: readonly FinderGym[],
  viewport: MapViewport,
  {
    selectedSlug,
    coarsened,
    filter = NO_FILTER,
  }: { selectedSlug: string | null; coarsened: boolean; filter?: GymFinderFilter },
): MapMarker<FinderGym>[] {
  // The selected gym keeps its pin whatever the filter says: you picked it.
  const pins = gyms.filter((gym) => gymMatchesFilter(gym, filter) || gym.slug === selectedSlug);
  const keepKeys = selectedSlug ? [selectedSlug] : [];
  const markers = clusterPins({
    pins,
    keyOf: slugOf,
    zoom: viewport.zoom,
    bounds: viewport.bounds,
    maxMarkers: coarsened ? MARKER_CAP_AFTER_COARSEN : MAX_MAP_MARKERS,
    unclusteredKeys: keepKeys,
  });
  // A pin just across a cell edge from a cluster would sit under it: the cluster takes it.
  return absorbNearbyPins(markers, { zoom: viewport.zoom, keyOf: slugOf, keepKeys });
}

/** True when the markers came from a grid coarser than the camera's zoom (any cluster id at a lower grid zoom). */
export function markersCoarsened(markers: readonly MapMarker<FinderGym>[], zoom: number): boolean {
  const cameraGrid = Math.max(0, Math.floor(zoom));
  return markers.some((marker) => marker.kind === 'cluster' && Number(marker.id.split(':')[1]) < cameraGrid);
}

/**
 * The camera centre that puts `target` in the middle of the map you can see:
 * below the top controls, above the panel or place card.
 */
export function cameraCenterFor(target: LatLng, zoom: number, insets: ViewportInsets): LatLng {
  return centerForVisibleRegion({ target, zoom, insets });
}
