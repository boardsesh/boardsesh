/**
 * Tells the climber's own map moves from the ones the page makes, so only a
 * pan or zoom by the climber reaches the `#map=` hash. The page's moves are a
 * camera move (a pin, a cluster, the visitor's location) and a resize: a
 * rotation or window resize makes Leaflet's `invalidateSize()` fire `moveend`
 * as if the map had been dragged, and the view it settles on is usually the
 * visitor's own location, which must never be written to the URL.
 *
 * Leaflet fires `moveend` synchronously inside `setView` without animation and
 * inside `invalidateSize`, so those run inside `during`. An animated move
 * (`flyTo`) ends later and is marked with `startAnimated`.
 */
export type MapMoveSource = {
  /** Run a page move whose `moveend`, if any, fires before it returns. */
  during: (move: () => void) => void;
  /** A page move whose `moveend` arrives later. */
  startAnimated: () => void;
  /** At `moveend`: true when the climber moved the map. Uses up an animated page move. */
  takeMoveEnd: () => boolean;
};

export function createMapMoveSource(): MapMoveSource {
  let pageMovesRunning = 0;
  let animatedPageMove = false;
  return {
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
    takeMoveEnd: () => {
      if (pageMovesRunning > 0) {
        return false;
      }
      if (animatedPageMove) {
        animatedPageMove = false;
        return false;
      }
      return true;
    },
  };
}
