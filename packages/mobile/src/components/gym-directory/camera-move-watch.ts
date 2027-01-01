// Whether the climber has moved the map since our last flight. The map reports
// every camera change the same way, whoever caused it, and a pan too far out to
// search around leaves no view centre behind, so this keeps its own record.

import { movedEnough } from '../../lib/coords-moved-enough';
import type { Coords } from '../../lib/use-device-location';

/** Reports this soon after the map opens or we fly are the map's own. */
export const OWN_MOVE_MS = 1500;
const ZOOM_TOLERANCE = 0.5;

type Camera = { center: Coords; zoom?: number };

export function createCameraMoveWatch() {
  let ownMoveAt: number | null = null;
  let resting: Camera | null = null;
  let moved = false;
  return {
    /** We are flying the camera: whatever the climber did before is over. */
    flew(this: void) {
      ownMoveAt = Date.now();
      resting = null;
      moved = false;
    },
    /** Google Maps has loaded and replays our last flight, however long ago we asked for it. */
    mapLoaded(this: void) {
      ownMoveAt = Date.now();
      resting = null;
    },
    /** `flightPending`: a flight we asked for has not settled yet. */
    report(this: void, camera: Camera, flightPending: boolean) {
      const now = Date.now();
      ownMoveAt ??= now;
      if (!resting || flightPending || now - ownMoveAt < OWN_MOVE_MS) {
        resting = camera;
        return;
      }
      const zoomed = Math.abs((camera.zoom ?? 0) - (resting.zoom ?? 0)) > ZOOM_TOLERANCE;
      moved ||= zoomed || movedEnough(camera.center, resting.center);
    },
    hasMoved: (): boolean => moved,
  };
}
