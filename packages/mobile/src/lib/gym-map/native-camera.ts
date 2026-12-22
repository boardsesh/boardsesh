import type { CameraMove } from './map-viewport';

/** The shared map maths (`@boardsesh/gym-finder`) is web-mercator zoom on 256-pt tiles. */
const TILE_POINTS = 256;

/**
 * Google Maps can mount and never draw (a bad key, no connection, a layout
 * failure), and none of those throws. Without a load by then, the panel takes
 * the screen as if there were no map.
 */
export const MAP_LOAD_TIMEOUT_MS = 15_000;

/**
 * How far expo-maps' zoom sits below ours on this platform. Apple Maps reads
 * and takes zoom as log2(360 / longitudeDelta) across the whole view
 * (expo-maps `MapUtils.swift`), so a 402 pt map is 1.57 times wider in
 * longitude than 256-pt tile maths says: 0.65 zoom levels. Google Maps uses
 * 256 dp tiles, the same as ours.
 */
export function nativeZoomOffset(platform: string, mapWidth: number): number {
  return platform === 'ios' && mapWidth > 0 ? Math.log2(mapWidth / TILE_POINTS) : 0;
}

/** Our zoom as the native map takes it. */
export function toNativeZoom(zoom: number, offset: number): number {
  return zoom - offset;
}

/** A native `onCameraMove` with its zoom in our units. */
export function cameraMoveInOurZoom(event: CameraMove, offset: number): CameraMove {
  return offset === 0 || event.zoom == null ? event : { ...event, zoom: event.zoom + offset };
}
