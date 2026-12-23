import type { MapBounds } from '@boardsesh/gym-finder';

/** The longitude wrapped into −180…180, as Leaflet reports it after panning round the world. */
export function wrapLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * `lng` moved a whole number of turns to the world copy nearest `centerLng`.
 * Leaflet draws a marker at its literal longitude and `worldCopyJump` moves
 * only the camera, so with the camera on 180° a gym at −171.76° would sit a
 * world away; at 188.24° it sits on screen beside the gyms west of the line.
 */
export function nearestWorldCopy(lng: number, centerLng: number): number {
  return lng + 360 * Math.round((centerLng - lng) / 360);
}

/**
 * Leaflet's view edges in the shared package's terms. Across the antimeridian
 * Leaflet reports them unwrapped (west 170, east 190), while `isInBounds` reads
 * a crossing as west > east, so each edge is wrapped (170, −170). A view 360°
 * or wider shows every longitude and spans −180…180 instead, the rule
 * `viewportFromCamera` follows on the app: wrapped, its edges would meet and
 * the list would empty.
 */
export function wrapViewBounds(bounds: MapBounds): MapBounds {
  if (bounds.east - bounds.west >= 360) {
    return { ...bounds, west: -180, east: 180 };
  }
  return { ...bounds, west: wrapLongitude(bounds.west), east: wrapLongitude(bounds.east) };
}
