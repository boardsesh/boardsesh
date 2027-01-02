import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OWN_MOVE_MS, createCameraMoveWatch } from '../camera-move-watch';

const WORLD = { center: { latitude: 25, longitude: 0 }, zoom: 2 };
const SPAIN = { center: { latitude: 40, longitude: -4 }, zoom: 6 };
const LONDON = { center: { latitude: 51.5, longitude: -0.1 }, zoom: 10 };

/** A map that has opened on the world and come to rest there. */
function restingOnWorld() {
  const watch = createCameraMoveWatch();
  watch.report(WORLD, false);
  vi.advanceTimersByTime(OWN_MOVE_MS);
  return watch;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createCameraMoveWatch', () => {
  it('notices a pan or a zoom, not a nudge', () => {
    const nudged = restingOnWorld();
    nudged.report({ center: { latitude: 25.01, longitude: 0 }, zoom: 2.1 }, false);
    expect(nudged.hasMoved()).toBe(false);

    const panned = restingOnWorld();
    panned.report({ ...WORLD, center: SPAIN.center }, false);
    expect(panned.hasMoved()).toBe(true);

    const zoomed = restingOnWorld();
    zoomed.report({ ...WORLD, zoom: 4 }, false);
    expect(zoomed.hasMoved()).toBe(true);
  });

  it('does not take the map settling into its opening view for a pan', () => {
    const watch = createCameraMoveWatch();
    watch.report(WORLD, false);
    watch.report({ ...WORLD, center: { latitude: 0, longitude: 0 } }, false);
    vi.advanceTimersByTime(OWN_MOVE_MS);
    watch.report({ ...WORLD, center: { latitude: 0, longitude: 0 } }, false);
    expect(watch.hasMoved()).toBe(false);
  });

  it('forgets a pan once we fly, and ignores every frame of the flight', () => {
    const watch = restingOnWorld();
    watch.report(SPAIN, false);
    watch.flew();
    expect(watch.hasMoved()).toBe(false);
    watch.report(SPAIN, true);
    vi.advanceTimersByTime(OWN_MOVE_MS * 4);
    watch.report(LONDON, true);
    watch.report(LONDON, false);
    expect(watch.hasMoved()).toBe(false);
  });

  it('ignores a flight replayed when a slow map loads', () => {
    const watch = createCameraMoveWatch();
    watch.flew();
    vi.advanceTimersByTime(OWN_MOVE_MS * 4);
    watch.report(SPAIN, false);
    watch.mapLoaded();
    watch.report(SPAIN, false);
    watch.report(WORLD, false);
    expect(watch.hasMoved()).toBe(false);
  });
});
