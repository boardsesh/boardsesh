// Where the full-screen gym map opens when another map hands it the view. The
// picker card's Expand passes its centre, zoom and board types as route
// params, so a climber who searched Sheffield in the card lands on Sheffield
// with the same chips on (#8961, pick B1).

import { isFinderBoardType } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { nativeZoomOffset } from './native-camera';

/** The route params, as strings. `boardType` is one type or several, comma-separated. */
export type GymMapStartParams = { lat?: string; lng?: string; zoom?: string; boardType?: string };

/** A camera in the shared map maths' zoom (256-pt tiles). */
export type GymMapStartCamera = { latitude: number; longitude: number; zoom: number };

const MIN_ZOOM = 2;
const MAX_ZOOM = 18;

/**
 * The params for a view on another expo-maps map. `nativeZoom` is that map's
 * own zoom, which on iOS depends on its width (native-camera.ts), so it is
 * converted with the width it was measured at.
 */
export function gymMapStartParams({
  center,
  nativeZoom,
  mapWidth,
  platform,
  boardTypes,
}: {
  center: { latitude: number; longitude: number } | null;
  nativeZoom?: number;
  mapWidth: number;
  platform: string;
  boardTypes?: readonly string[];
}): GymMapStartParams {
  const params: GymMapStartParams = {};
  if (center) {
    params.lat = center.latitude.toFixed(5);
    params.lng = center.longitude.toFixed(5);
    if (nativeZoom !== undefined && Number.isFinite(nativeZoom)) {
      params.zoom = (nativeZoom + nativeZoomOffset(platform, mapWidth)).toFixed(2);
    }
  }
  const types = [...new Set(boardTypes ?? [])].filter(isFinderBoardType);
  if (types.length > 0) {
    params.boardType = types.join(',');
  }
  return params;
}

/** The camera the params name, or null without a usable centre. A missing zoom takes `fallbackZoom`. */
export function gymMapStartCamera(params: GymMapStartParams, fallbackZoom: number): GymMapStartCamera | null {
  if (!params.lat || !params.lng) {
    return null;
  }
  const latitude = Number(params.lat);
  const longitude = Number(params.lng);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  ) {
    return null;
  }
  const zoom = params.zoom ? Number(params.zoom) : Number.NaN;
  return {
    latitude,
    longitude,
    zoom: Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : fallbackZoom,
  };
}

/** The board types the params name, finder types only, each once. */
export function gymMapStartBoardTypes(boardType: string | undefined): BoardName[] {
  if (!boardType) {
    return [];
  }
  return [...new Set(boardType.split(','))].filter(isFinderBoardType) as BoardName[];
}
