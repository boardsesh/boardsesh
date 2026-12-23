import { describe, expect, it } from 'vitest';
import { copy, GYM_FINDER_COPY, type FinderState } from '@boardsesh/gym-finder';
import {
  fallbackCoverage,
  fallbackReadOf,
  nextFallbackCentre,
  stateWithinFallbackReach,
  viewInsideRead,
} from '../fallback-reach';
import type { MapViewport } from '../map-viewport';

const LONDON = { lat: 51.5, lng: -0.12 };

function viewAt(lat: number, lng: number, zoom: number, half = 0.002): MapViewport {
  return {
    center: { lat, lng },
    zoom,
    bounds: { north: lat + half, south: lat - half, east: lng + half, west: lng - half },
  };
}

/** `count` rows on the centre, the last `northKm` north of it. */
function rows(count: number, northKm: number) {
  return [
    ...Array.from({ length: count - 1 }, () => ({ latitude: LONDON.lat, longitude: LONDON.lng })),
    { latitude: LONDON.lat + northKm / 111.195, longitude: LONDON.lng },
  ];
}

function state(key: FinderState['key'], actions: FinderState['actions'] = []): FinderState {
  return {
    key,
    title: copy(GYM_FINDER_COPY.state.area, { count: 3 }),
    body: null,
    actions,
    notice: null,
    prompt: null,
  };
}

describe('fallbackReadOf', () => {
  it('covers the whole radius when the read holds every gym in it', () => {
    expect(fallbackReadOf(LONDON, rows(30, 2), 30, 50)).toMatchObject({ reachMeters: 50_000, cut: false });
  });

  it('covers a cut read only out to its farthest gym, less 1%', () => {
    const read = fallbackReadOf(LONDON, rows(50, 2), 120, 50);
    expect(read.cut).toBe(true);
    expect(read.reachMeters).toBeGreaterThan(1970);
    expect(read.reachMeters).toBeLessThan(1990);
  });

  it('skips rows without a position', () => {
    const read = fallbackReadOf(LONDON, [...rows(2, 1), { latitude: null, longitude: null }], 9, 50);
    expect(read.reachMeters).toBeLessThan(1000);
  });
});

describe('viewInsideRead', () => {
  const read = fallbackReadOf(LONDON, rows(50, 2), 120, 50);

  it('needs every corner inside the reach', () => {
    expect(viewInsideRead(viewAt(LONDON.lat, LONDON.lng, 16).bounds, read)).toBe(true);
    expect(viewInsideRead(viewAt(LONDON.lat, LONDON.lng, 12, 0.03).bounds, read)).toBe(false);
  });
});

describe('nextFallbackCentre', () => {
  it('reads first at the view centre, rounded to 3 dp', () => {
    expect(nextFallbackCentre(null, viewAt(51.50049, -0.12051, 12), null)).toEqual({ lat: 51.5, lng: -0.121 });
  });

  it('keeps a complete read until the centre moves 20 km', () => {
    const read = fallbackReadOf(LONDON, rows(30, 2), 30, 50);
    expect(nextFallbackCentre(LONDON, viewAt(51.6, LONDON.lng, 12), read)).toBe(LONDON);
    expect(nextFallbackCentre(LONDON, viewAt(51.7, LONDON.lng, 12), read)).toEqual({ lat: 51.7, lng: -0.12 });
  });

  it('reads again once the centre leaves a cut read, at least 1 km on', () => {
    const wide = fallbackReadOf(LONDON, rows(50, 2), 120, 50);
    expect(nextFallbackCentre(LONDON, viewAt(51.51, LONDON.lng, 14), wide)).toBe(LONDON);
    expect(nextFallbackCentre(LONDON, viewAt(51.52, LONDON.lng, 14), wide)).toEqual({ lat: 51.52, lng: -0.12 });
    const tight = fallbackReadOf(LONDON, rows(50, 0.1), 120, 50);
    expect(nextFallbackCentre(LONDON, viewAt(51.505, LONDON.lng, 16), tight)).toBe(LONDON);
  });

  it('never reads below the zoomed-out line', () => {
    expect(nextFallbackCentre(null, viewAt(30, 10, 4), null)).toBeNull();
    expect(nextFallbackCentre(LONDON, viewAt(30, 10, 4), null)).toBe(LONDON);
  });
});

describe('fallbackCoverage', () => {
  const cut = fallbackReadOf(LONDON, rows(50, 2), 120, 50);
  const whole = fallbackReadOf(LONDON, rows(30, 2), 30, 50);

  it('says "of N" only when a cut read stops short of the view', () => {
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 16), cut)).toEqual({ total: undefined, zoomedOut: false });
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 12, 0.03), cut)).toEqual({ total: 120, zoomedOut: false });
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 12, 0.03), whole)).toEqual({
      total: undefined,
      zoomedOut: false,
    });
  });

  it('asks to zoom in past a complete read, or below the zoomed-out line', () => {
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 6, 5), whole).zoomedOut).toBe(true);
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 4), null).zoomedOut).toBe(true);
    expect(fallbackCoverage(viewAt(LONDON.lat, LONDON.lng, 12), null)).toEqual({ total: undefined, zoomedOut: false });
  });
});

describe('stateWithinFallbackReach', () => {
  it('turns "no gyms here" into "zoom in" where a cut read never looked', () => {
    const next = stateWithinFallbackReach(state('emptyArea', ['goToNearest', 'addGym']), {
      total: 120,
      zoomedOut: false,
    });
    expect(next).toMatchObject({ key: 'zoomedOut', title: null, actions: [] });
    expect(next.body).toEqual(copy(GYM_FINDER_COPY.state.zoomedOutBody));
  });

  it('drops the count from a view past a complete read', () => {
    expect(stateWithinFallbackReach(state('area'), { total: undefined, zoomedOut: true })).toMatchObject({
      key: 'zoomedOut',
      title: null,
    });
  });

  it('keeps a listed count, and every state that says nothing about the view', () => {
    const truncated = state('truncated');
    expect(stateWithinFallbackReach(truncated, { total: 120, zoomedOut: false })).toBe(truncated);
    const error = state('error');
    expect(stateWithinFallbackReach(error, { total: undefined, zoomedOut: true })).toBe(error);
  });
});
