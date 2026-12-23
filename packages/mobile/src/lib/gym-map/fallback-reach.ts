// What the capped `searchGyms` fallback read covers (epic #8961), and so when
// to read again and what the state line may say about the view. The same rule
// as the web finder's `use-finder-fallback.ts`; both move into
// `@boardsesh/gym-finder` once the stack merges.

import {
  copy,
  GYM_FINDER_COPY,
  haversineMeters,
  roundCoordinate,
  ZOOMED_OUT_BELOW_ZOOM,
  type FinderState,
  type LatLng,
  type MapBounds,
} from '@boardsesh/gym-finder';
import type { MapViewport } from './map-viewport';

/** A pan shorter than this keeps a complete read: its 50 km circle still covers the view's centre. */
export const FALLBACK_REREAD_METERS = 20_000;
/** The shortest pan that reads again, however dense the gyms: a floor against a read per settle. */
export const FALLBACK_MIN_REREAD_METERS = 1_000;
/**
 * `searchGyms` orders by distance on the spheroid; the finder measures on a
 * sphere. Shaving 1% off a capped read's reach keeps the two from disagreeing
 * about a gym right at its edge.
 */
const SPHERE_MARGIN = 0.99;

/** One answered read: where it was centred and how far out it holds every gym. */
export type FallbackRead = {
  centre: LatLng;
  reachMeters: number;
  /** The read stopped at its page cap with more gyms inside the radius. */
  cut: boolean;
  totalCount: number;
};

/** What the state line may say about the view from the read in hand. */
export type FallbackCoverage = {
  /** Gyms within the radius, for "Showing the closest N of {{total}}": only when the cut read stops short of the view. */
  total: number | undefined;
  /** Too far out to read, or the view reaches past a complete read's circle: counts would describe the circle. */
  zoomedOut: boolean;
};

type ReadRow = { latitude?: number | null; longitude?: number | null };

/**
 * How far from its centre a read holds every gym. A complete read covers its
 * whole radius. One cut at the page cap covers only out to its farthest row,
 * since `searchGyms` returns the closest first: the next gym may sit just past it.
 */
export function fallbackReadOf(
  centre: LatLng,
  rows: readonly ReadRow[],
  totalCount: number,
  radiusKm: number,
): FallbackRead {
  const cut = totalCount > rows.length;
  if (!cut) {
    return { centre, reachMeters: radiusKm * 1000, cut, totalCount };
  }
  let farthest = 0;
  for (const row of rows) {
    if (typeof row.latitude === 'number' && typeof row.longitude === 'number') {
      farthest = Math.max(farthest, haversineMeters(centre, { lat: row.latitude, lng: row.longitude }));
    }
  }
  return { centre, reachMeters: farthest * SPHERE_MARGIN, cut, totalCount };
}

/** Every corner of the view lies within the read's reach, so what it found is the whole view. */
export function viewInsideRead(bounds: MapBounds, read: FallbackRead): boolean {
  const { north, south, east, west } = bounds;
  const corners: LatLng[] = [
    { lat: north, lng: west },
    { lat: north, lng: east },
    { lat: south, lng: west },
    { lat: south, lng: east },
  ];
  return corners.every((corner) => haversineMeters(read.centre, corner) <= read.reachMeters);
}

/**
 * Where the next read sits: `current` while the view's centre stays within the
 * last read's reach (20 km for a complete read, at least 1 km for a cut one),
 * else the view's centre rounded to 3 dp (about 110 m). No read below the
 * zoomed-out line: the list asks you to zoom in there.
 */
export function nextFallbackCentre(
  current: LatLng | null,
  view: MapViewport,
  read: FallbackRead | null,
): LatLng | null {
  if (view.zoom < ZOOMED_OUT_BELOW_ZOOM) {
    return current;
  }
  const next = { lat: roundCoordinate(view.center.lat), lng: roundCoordinate(view.center.lng) };
  const rereadMeters = Math.min(
    FALLBACK_REREAD_METERS,
    Math.max(FALLBACK_MIN_REREAD_METERS, read?.reachMeters ?? FALLBACK_REREAD_METERS),
  );
  return current && haversineMeters(current, next) < rereadMeters ? current : next;
}

export function fallbackCoverage(view: MapViewport, read: FallbackRead | null): FallbackCoverage {
  const covered = read !== null && viewInsideRead(view.bounds, read);
  return {
    // "Of N" only when the cut read stopped short of the view: 30 of 30, or a view inside the 50, is complete.
    total: read && read.cut && !covered ? read.totalCount : undefined,
    zoomedOut: view.zoom < ZOOMED_OUT_BELOW_ZOOM || (read !== null && !read.cut && !covered),
  };
}

/** Bodies whose words count or describe the gyms in the view. */
const VIEW_COUNT_KEYS: ReadonlySet<FinderState['key']> = new Set([
  'area',
  'truncated',
  'emptyArea',
  'filteredEmpty',
  'zoomedOut',
]);
/** Bodies that say the view has no gyms (or none that match). */
const ABSENCE_KEYS: ReadonlySet<FinderState['key']> = new Set(['emptyArea', 'filteredEmpty']);

/**
 * A view the read never fully covered gets "zoom in", with no count: never
 * "0 gyms here" over a city the read did not reach. A cut read that stops
 * short of the view still lists what it has as "Showing the closest N of M".
 */
export function stateWithinFallbackReach(state: FinderState, coverage: FallbackCoverage): FinderState {
  const zoomIn =
    (coverage.zoomedOut && VIEW_COUNT_KEYS.has(state.key)) ||
    (coverage.total !== undefined && ABSENCE_KEYS.has(state.key));
  if (!zoomIn) {
    return state;
  }
  return {
    ...state,
    key: 'zoomedOut',
    title: null,
    body: copy(GYM_FINDER_COPY.state.zoomedOutBody),
    // Clearing filters still helps; adding a gym where the read never looked does not.
    actions: state.actions.filter((action) => action === 'clearFilters'),
  };
}
