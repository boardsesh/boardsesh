import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import * as leaflet from 'leaflet';
import { GESTURE_MOVE_MS, createMapMoveSource } from '../map-move-source';

/** A Leaflet map in jsdom, whose container reports the size we give it. */
function mapOfSize(width: number, height: number) {
  const container = document.createElement('div');
  const size = { width, height };
  Object.defineProperty(container, 'clientWidth', { get: () => size.width });
  Object.defineProperty(container, 'clientHeight', { get: () => size.height });
  document.body.append(container);
  const map = leaflet.map(container, { zoomAnimation: false, fadeAnimation: false, inertia: false });
  map.setView([51.5, -0.12], 12);
  const resizeTo = (nextWidth: number, nextHeight: number) =>
    Object.assign(size, { width: nextWidth, height: nextHeight });
  return { map, resizeTo };
}

/** What finder-map does: every `moveend`, classified, on a clock the test moves. */
function recordMoves(map: leaflet.Map) {
  const source = createMapMoveSource();
  const clock = { now: 1_000 };
  const byUser: boolean[] = [];
  map.on('dragstart', source.dragStarted);
  map.on('moveend', () => byUser.push(source.takeMoveEnd(clock.now)));
  return { source, clock, byUser };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createMapMoveSource', () => {
  it('does not count the moveend a rotation or window resize fires', () => {
    const { map, resizeTo } = mapOfSize(390, 844);
    const { source, byUser } = recordMoves(map);

    resizeTo(844, 390);
    source.during(() => map.invalidateSize());

    expect(byUser).toEqual([false]);
  });

  it('does not count Leaflet’s own window-resize move, which ends 200 ms later', () => {
    vi.useFakeTimers();
    const { map, resizeTo } = mapOfSize(1440, 900);
    const { byUser } = recordMoves(map);

    resizeTo(1100, 760);
    map.invalidateSize({ debounceMoveend: true });
    vi.advanceTimersByTime(250);

    expect(byUser).toEqual([false]);
  });

  it('counts a drag', () => {
    const { map } = mapOfSize(1440, 900);
    const { byUser } = recordMoves(map);

    map.fire('dragstart');
    map.panBy([120, 0], { animate: false });

    expect(byUser).toEqual([true]);
  });

  it('counts a wheel, key or button zoom that moves the map at once, and lets a stale one expire', () => {
    const { map } = mapOfSize(1440, 900);
    const { source, clock, byUser } = recordMoves(map);

    source.gestured(clock.now);
    clock.now += 40;
    map.setZoom(13);

    source.gestured(clock.now);
    clock.now += GESTURE_MOVE_MS + 100; // a wheel at max zoom moved nothing
    map.panBy([0, 80], { animate: false });

    expect(byUser).toEqual([true, false]);
  });

  it('does not count a camera move, with or without animation, even right after a tap', () => {
    const { map } = mapOfSize(1440, 900);
    const { source, clock, byUser } = recordMoves(map);

    source.gestured(clock.now); // the tap on a cluster
    source.startAnimated();
    map.fire('moveend'); // the flyTo's end, which arrives later
    source.during(() => map.setView([53.48, -2.24], 13, { animate: false }));

    expect(byUser).toEqual([false, false]);
  });
});
