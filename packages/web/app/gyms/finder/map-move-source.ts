/**
 * Tells the climber's own map moves from every other one, so only a pan or a
 * zoom by the climber reaches the `#map=` hash. A move counts as theirs only
 * when a gesture of theirs started it; anything else is the page's or
 * Leaflet's own. Those include a camera move (a pin, a cluster, the visitor's
 * location), a resize (`invalidateSize()` fires `moveend` as if the map had
 * been dragged, and Leaflet's window-resize handler does so again 200 ms
 * later), and the pan back inside `maxBounds` that can follow either. Their
 * views are usually the visitor's own location, which must never reach the URL.
 *
 * - A drag is theirs from `dragstart` to the `moveend` after its inertia.
 * - A zoom or keyboard gesture (wheel, double-click, pinch, arrow keys, the
 *   zoom buttons) owns a `moveend` that follows within `GESTURE_MOVE_MS`;
 *   one that moved nothing (zoom at its limit) expires.
 * - A page move overrides both: a synchronous one runs inside `during`, an
 *   animated one (`flyTo`) is marked with `startAnimated`.
 */
export const GESTURE_MOVE_MS = 500;

export type MapMoveSource = {
  /** The climber started dragging the map. */
  dragStarted: () => void;
  /** A wheel, double-click, pinch, key or zoom button gesture ended at `now` (ms). */
  gestured: (now: number) => void;
  /** Run a page move whose `moveend`, if any, fires before it returns. */
  during: (move: () => void) => void;
  /** A page move whose `moveend` arrives later. */
  startAnimated: () => void;
  /** At `moveend`: true when the climber moved the map. Uses up the gesture. */
  takeMoveEnd: (now: number) => boolean;
  /** A page move is under way: a zoom that starts now is the page's, not the climber's. */
  pageMoving: () => boolean;
};

export function createMapMoveSource(): MapMoveSource {
  let pageMovesRunning = 0;
  let animatedPageMove = false;
  let dragging = false;
  let gestureAt: number | null = null;
  return {
    dragStarted: () => {
      dragging = true;
    },
    gestured: (now) => {
      gestureAt = now;
    },
    during: (move) => {
      pageMovesRunning += 1;
      try {
        move();
      } finally {
        pageMovesRunning -= 1;
      }
    },
    startAnimated: () => {
      animatedPageMove = true;
    },
    takeMoveEnd: (now) => {
      if (pageMovesRunning > 0) {
        return false;
      }
      if (animatedPageMove) {
        animatedPageMove = false;
        gestureAt = null;
        return false;
      }
      const byUser = dragging || (gestureAt !== null && now - gestureAt <= GESTURE_MOVE_MS);
      dragging = false;
      gestureAt = null;
      return byUser;
    },
    pageMoving: () => pageMovesRunning > 0 || animatedPageMove,
  };
}
