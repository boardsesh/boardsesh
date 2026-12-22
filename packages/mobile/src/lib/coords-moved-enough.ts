import type { Coords } from './use-device-location';

/**
 * How far the camera must move (degrees) before a settled pan is worth a new
 * gym read. The read covers 50 km, so a nudge under about 4 km isn't worth
 * one, and the margin also absorbs the camera settling after a fly we asked for.
 */
export const MIN_MOVE_DEG = 0.04;

/** True when `first` and `second` are far enough apart for a new read around the new one. */
export function movedEnough(first: Coords, second: Coords): boolean {
  const latitudeDelta = first.latitude - second.latitude;
  const longitudeDelta = first.longitude - second.longitude;
  return latitudeDelta * latitudeDelta + longitudeDelta * longitudeDelta >= MIN_MOVE_DEG * MIN_MOVE_DEG;
}
