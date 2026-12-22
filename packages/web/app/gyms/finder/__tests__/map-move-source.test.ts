import { describe, expect, it } from 'vite-plus/test';
import * as leaflet from 'leaflet';
import { createMapMoveSource } from '../map-move-source';

/** A Leaflet map in jsdom, whose container reports the size we give it. */
function mapOfSize(width: number, height: number) {
  const container = document.createElement('div');
  const size = { width, height };
  Object.defineProperty(container, 'clientWidth', { get: () => size.width });
  Object.defineProperty(container, 'clientHeight', { get: () => size.height });
  document.body.append(container);
  const map = leaflet.map(container, { zoomAnimation: false, fadeAnimation: false, inertia: false });
  map.setView([51.5, -0.12], 12);
  return {
    map,
    resizeTo: (nextWidth: number, nextHeight: number) => Object.assign(size, { width: nextWidth, height: nextHeight }),
  };
}

/** What finder-map does: every `moveend`, classified. */
function recordMoves(map: leaflet.Map, source = createMapMoveSource()) {
  const byUser: boolean[] = [];
  map.on('moveend', () => byUser.push(source.takeMoveEnd()));
  return { source, byUser };
}

describe('createMapMoveSource', () => {
  it('does not count the moveend a rotation or window resize fires as the climber’s', () => {
    const { map, resizeTo } = mapOfSize(390, 844);
    const { source, byUser } = recordMoves(map);

    resizeTo(844, 390);
    source.during(() => map.invalidateSize());

    expect(byUser).toEqual([false]);
  });

  it('counts a pan the page did not make', () => {
    const { map } = mapOfSize(1440, 900);
    const { byUser } = recordMoves(map);

    map.panBy([120, 0], { animate: false });

    expect(byUser).toEqual([true]);
  });

  it('does not count a camera move, with or without animation', () => {
    const { map } = mapOfSize(1440, 900);
    const { source, byUser } = recordMoves(map);

    source.during(() => map.setView([53.48, -2.24], 13, { animate: false }));
    source.startAnimated();
    map.fire('moveend'); // a flyTo's end, which arrives later

    expect(byUser).toEqual([false, false]);
  });

  it('counts the climber’s next pan after a resize that did not move the map', () => {
    const { map } = mapOfSize(1440, 900);
    const { source, byUser } = recordMoves(map);

    source.during(() => map.invalidateSize()); // same size: Leaflet fires no moveend
    map.panBy([0, 80], { animate: false });

    expect(byUser).toEqual([true]);
  });
});
