/**
 * Camera and viewport maths for the finder map, the same on expo-maps and
 * Leaflet: which gyms are on screen, nearest first, where the camera must sit
 * so a target lands in the part of the map a panel does not cover, and where
 * the map opens. Great-circle distance itself (`haversineMeters`) lives in
 * `distance.ts`, beside the formatter that prints it.
 *
 * Positions are Web Mercator with 256-unit tiles, the zoom both map SDKs and
 * Leaflet use. "px" below means screen points on the app and CSS pixels on the
 * web: whichever unit the caller measured the panel in.
 */
import { EARTH_RADIUS_METERS, haversineMeters, type LatLng } from './distance';
import type { FinderGym } from './finder-gym';

/** `west > east` means the box crosses the antimeridian. */
export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/** Map edges covered by chrome (a bottom panel, a top search bar), in px. */
export interface ViewportInsets {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export const TILE_SIZE = 256;
/** Mercator's latitude limit: the map has no rows past it. */
const MAX_LATITUDE = 85.05112878;

export function isInBounds(point: LatLng, bounds: MapBounds): boolean {
  if (point.lat > bounds.north || point.lat < bounds.south) {
    return false;
  }
  return bounds.west <= bounds.east
    ? point.lng >= bounds.west && point.lng <= bounds.east
    : point.lng >= bounds.west || point.lng <= bounds.east;
}

/** The gyms inside the box, in input order. One pass over ~3,000 rows: cheap enough to run on every camera settle. */
export function gymsInBounds<Gym extends LatLng>(gyms: readonly Gym[], bounds: MapBounds): Gym[] {
  return gyms.filter((gym) => isInBounds(gym, bounds));
}

export interface WithDistance<Gym> {
  gym: Gym;
  distanceMeters: number;
}

/** Nearest first. Equal distances keep input order (the sort is stable). */
export function sortByDistance<Gym extends LatLng>(gyms: readonly Gym[], origin: LatLng): WithDistance<Gym>[] {
  return gyms
    .map((gym) => ({ gym, distanceMeters: haversineMeters(origin, gym) }))
    .sort((left, right) => left.distanceMeters - right.distanceMeters);
}

export interface WorldPoint {
  x: number;
  y: number;
}

/** A position in world px at `zoom` (the world is `256 × 2^zoom` px wide). */
export function projectToWorld(point: LatLng, zoom: number): WorldPoint {
  const worldSize = TILE_SIZE * 2 ** zoom;
  const lat = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, point.lat));
  const sinLat = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((point.lng + 180) / 360) * worldSize,
    y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize,
  };
}

/** The inverse of {@link projectToWorld}; x wraps round the world, y is clamped to it. */
export function unprojectFromWorld(world: WorldPoint, zoom: number): LatLng {
  const worldSize = TILE_SIZE * 2 ** zoom;
  const x = (((world.x % worldSize) + worldSize) % worldSize) / worldSize;
  const y = Math.max(0, Math.min(worldSize, world.y)) / worldSize;
  const lng = x * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return { lat, lng };
}

/**
 * The camera centre that puts `target` in the middle of the visible part of the
 * map: above a bottom panel, below a top bar. Without insets it is the target.
 */
export function centerForVisibleRegion({
  target,
  zoom,
  insets = {},
}: {
  target: LatLng;
  zoom: number;
  insets?: ViewportInsets;
}): LatLng {
  const { top = 0, bottom = 0, left = 0, right = 0 } = insets;
  const world = projectToWorld(target, zoom);
  return unprojectFromWorld({ x: world.x + (right - left) / 2, y: world.y + (bottom - top) / 2 }, zoom);
}

export interface CameraTarget {
  center: LatLng;
  zoom: number;
}

/**
 * The camera that fits `bounds` into the visible part of the map. A zero-size
 * box (one gym) gets `maxZoom`.
 */
export function fitBounds(
  bounds: MapBounds,
  viewport: ViewportSize,
  {
    padding = 48,
    insets = {},
    minZoom = 1,
    maxZoom = 18,
  }: { padding?: number; insets?: ViewportInsets; minZoom?: number; maxZoom?: number } = {},
): CameraTarget {
  const east = bounds.east < bounds.west ? bounds.east + 360 : bounds.east;
  const northWest = projectToWorld({ lat: bounds.north, lng: bounds.west }, 0);
  const southEast = projectToWorld({ lat: bounds.south, lng: east }, 0);
  const spanX = southEast.x - northWest.x;
  const spanY = southEast.y - northWest.y;
  const { top = 0, bottom = 0, left = 0, right = 0 } = insets;
  const usableWidth = Math.max(1, viewport.width - left - right - 2 * padding);
  const usableHeight = Math.max(1, viewport.height - top - bottom - 2 * padding);
  const fitZoom = Math.min(
    spanX > 0 ? Math.log2(usableWidth / spanX) : maxZoom,
    spanY > 0 ? Math.log2(usableHeight / spanY) : maxZoom,
  );
  const zoom = Math.max(minZoom, Math.min(maxZoom, fitZoom));
  return { center: centerForVisibleRegion({ target: boundsMiddle(bounds), zoom, insets }), zoom };
}

/** The middle of a box as the map draws it (Mercator), across the antimeridian too. */
export function boundsMiddle(bounds: MapBounds): LatLng {
  const east = bounds.east < bounds.west ? bounds.east + 360 : bounds.east;
  const northWest = projectToWorld({ lat: bounds.north, lng: bounds.west }, 0);
  const southEast = projectToWorld({ lat: bounds.south, lng: east }, 0);
  return unprojectFromWorld({ x: (northWest.x + southEast.x) / 2, y: (northWest.y + southEast.y) / 2 }, 0);
}

/** The box around some points, or null for none. Does not wrap the antimeridian. */
export function boundsOf(points: readonly LatLng[]): MapBounds | null {
  if (points.length === 0) {
    return null;
  }
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const point of points) {
    north = Math.max(north, point.lat);
    south = Math.min(south, point.lat);
    east = Math.max(east, point.lng);
    west = Math.min(west, point.lng);
  }
  return { north, south, east, west };
}

/**
 * Two gyms this close are one stretch of a country: 2,500 km joins Perth to
 * Adelaide (2,130 km) and Alaska's gyms to Seattle's, and never joins a
 * mis-coded row on another continent to the country's own gyms.
 */
const COUNTRY_LINK_METERS = 2_500_000;

/** A gym as a point on the unit sphere, so a pair's distance needs no trigonometry. */
function unitVector({ lat, lng }: LatLng): [number, number, number] {
  const latRadians = (lat * Math.PI) / 180;
  const lngRadians = (lng * Math.PI) / 180;
  return [
    Math.cos(latRadians) * Math.cos(lngRadians),
    Math.cos(latRadians) * Math.sin(lngRadians),
    Math.sin(latRadians),
  ];
}

/**
 * The largest group of gyms that chain together, each within
 * `COUNTRY_LINK_METERS` of another in the group (single linkage). We keep the
 * densest cluster rather than trimming the inner 90%: the stray rows are
 * mis-coded gyms (two Austrian gyms tagged AU, gyms near 120° E tagged CH), and
 * nothing caps how many there are, so a percentile cut keeps them once they
 * pass its share. They sit thousands of kilometres from the country's own gyms,
 * which a chain of nearby gyms never reaches. On a tie the first group wins.
 */
function largestCluster<T extends LatLng>(points: readonly T[]): T[] {
  const vectors = points.map(unitVector);
  // Straight-line distance through the sphere for the link's arc.
  const chord = 2 * Math.sin(COUNTRY_LINK_METERS / EARTH_RADIUS_METERS / 2);
  const chordSquared = chord * chord;
  const parent = points.map((_, index) => index);
  const root = (index: number): number => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  for (let left = 0; left < vectors.length; left += 1) {
    for (let right = left + 1; right < vectors.length; right += 1) {
      const [ax, ay, az] = vectors[left];
      const [bx, by, bz] = vectors[right];
      if ((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2 <= chordSquared) {
        parent[root(right)] = root(left);
      }
    }
  }
  const sizes = new Map<number, number>();
  let best = root(0);
  for (let index = 0; index < points.length; index += 1) {
    const group = root(index);
    const size = (sizes.get(group) ?? 0) + 1;
    sizes.set(group, size);
    if (size > (sizes.get(best) ?? 0)) {
      best = group;
    }
  }
  return points.filter((_, index) => root(index) === best);
}

/** At least this many gyms before the outer 2% on each side count as outliers (Hawaii for the US, Réunion for France). */
const OUTLIER_TRIM_MIN_GYMS = 20;
const OUTLIER_TRIM_SHARE = 0.02;
/** A country box never shrinks below this, so one gym does not open the map at street level. */
const MIN_REGION_SPAN_DEGREES = 0.5;
const REGION_PADDING_SHARE = 0.05;

function trimmedRange(values: number[]): [number, number] {
  values.sort((left, right) => left - right);
  const cut = values.length >= OUTLIER_TRIM_MIN_GYMS ? Math.floor(values.length * OUTLIER_TRIM_SHARE) : 0;
  return [values[cut], values[values.length - 1 - cut]];
}

function paddedRange([low, high]: [number, number], limit: number): [number, number] {
  const middle = (low + high) / 2;
  const half = Math.max(high - low, MIN_REGION_SPAN_DEGREES) / 2;
  const padded = half * (1 + 2 * REGION_PADDING_SHARE);
  return [Math.max(-limit, middle - padded), Math.min(limit, middle + padded)];
}

/**
 * Where the map opens without location: the box around the listed gyms in the
 * device's country (expo-localization `regionCode`, the web locale's region),
 * after mis-coded rows on other continents are left out (`largestCluster`).
 * Null when the country is unknown or has no gyms; the caller then shows the
 * world. Home walls are left out, as they are hidden by default.
 */
export function regionViewport(
  snapshot: { gyms: readonly FinderGym[] },
  countryCode: string | null | undefined,
): MapBounds | null {
  const country = countryCode?.trim().toUpperCase();
  if (!country) {
    return null;
  }
  const inCountry = snapshot.gyms.filter((gym) => gym.countryCode === country && !gym.homeWall);
  if (inCountry.length === 0) {
    return null;
  }
  const gyms = largestCluster(inCountry);
  const [south, north] = paddedRange(trimmedRange(gyms.map((gym) => gym.lat)), MAX_LATITUDE);
  const [west, east] = paddedRange(trimmedRange(gyms.map((gym) => gym.lng)), 180);
  return { north, south, east, west };
}
