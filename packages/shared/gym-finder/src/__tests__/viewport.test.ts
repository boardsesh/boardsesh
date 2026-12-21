import { describe, it, expect } from 'vitest';
import {
  centerForVisibleRegion,
  fitBounds,
  gymsInBounds,
  isInBounds,
  projectToWorld,
  regionViewport,
  sortByDistance,
  unprojectFromWorld,
  type MapBounds,
} from '../viewport';
import { roundCoordinate } from '../finder-gym';
import { LONDON, gym } from './fixtures';

const londonBox: MapBounds = { north: 51.7, south: 51.3, east: 0.3, west: -0.5 };

describe('bounds', () => {
  it('tests a point against a box, across the antimeridian too', () => {
    expect(isInBounds(LONDON, londonBox)).toBe(true);
    expect(isInBounds({ lat: 52, lng: 0 }, londonBox)).toBe(false);
    const pacific: MapBounds = { north: 10, south: -30, west: 170, east: -170 };
    expect(isInBounds({ lat: -18, lng: 178 }, pacific)).toBe(true);
    expect(isInBounds({ lat: -18, lng: -175 }, pacific)).toBe(true);
    expect(isInBounds({ lat: -18, lng: 0 }, pacific)).toBe(false);
  });

  it('keeps the gyms on screen in input order', () => {
    const gyms = [gym('a', { lng: -0.2 }), gym('far', { lat: 53.4, lng: -2.2 }), gym('b', { lng: 0.1 })];
    expect(gymsInBounds(gyms, londonBox).map((entry) => entry.slug)).toEqual(['a', 'b']);
  });

  it('sorts nearest first and keeps ties in input order', () => {
    const gyms = [gym('far', { lat: 51.6 }), gym('tie-1'), gym('near', { lat: 51.51 }), gym('tie-2')];
    const sorted = sortByDistance(gyms, { lat: 51.5074, lng: -0.1278 });
    expect(sorted.map((entry) => entry.gym.slug)).toEqual(['tie-1', 'tie-2', 'near', 'far']);
    expect(sorted[0].distanceMeters).toBe(0);
    expect(sorted[3].distanceMeters).toBeGreaterThan(10_000);
  });
});

describe('roundCoordinate', () => {
  it('keeps 3 dp by default and takes another precision for the URL hash', () => {
    expect(roundCoordinate(51.507412)).toBe(51.507);
    expect(roundCoordinate(-0.12776)).toBe(-0.128);
    expect(roundCoordinate(51.507412, 2)).toBe(51.51);
  });
});

describe('Web Mercator', () => {
  it('round-trips a position at any zoom', () => {
    for (const zoom of [0, 5, 11.5, 18]) {
      const back = unprojectFromWorld(projectToWorld(LONDON, zoom), zoom);
      expect(back.lat).toBeCloseTo(LONDON.lat, 9);
      expect(back.lng).toBeCloseTo(LONDON.lng, 9);
    }
  });

  it('puts zoom 0 on one 256 px tile', () => {
    expect(projectToWorld({ lat: 0, lng: 0 }, 0)).toEqual({ x: 128, y: 128 });
    expect(projectToWorld({ lat: 0, lng: 180 }, 1).x).toBe(512);
  });
});

describe('centerForVisibleRegion', () => {
  it('moves the camera so the target sits in the middle of the map above the panel', () => {
    const zoom = 12;
    const center = centerForVisibleRegion({ target: LONDON, zoom, insets: { bottom: 400, top: 100 } });
    const target = projectToWorld(LONDON, zoom);
    const camera = projectToWorld(center, zoom);
    // The visible middle is (400 − 100) / 2 = 150 px above the map's middle.
    expect(camera.y - target.y).toBeCloseTo(150, 6);
    expect(camera.x - target.x).toBeCloseTo(0, 6);
  });

  it('is the target itself without insets', () => {
    const center = centerForVisibleRegion({ target: LONDON, zoom: 9 });
    expect(center.lat).toBeCloseTo(LONDON.lat, 9);
    expect(center.lng).toBeCloseTo(LONDON.lng, 9);
  });
});

describe('fitBounds', () => {
  const viewport = { width: 400, height: 800 };

  it('fits the box inside the visible map', () => {
    const { center, zoom } = fitBounds(londonBox, viewport, { padding: 0 });
    const northWest = projectToWorld({ lat: londonBox.north, lng: londonBox.west }, zoom);
    const southEast = projectToWorld({ lat: londonBox.south, lng: londonBox.east }, zoom);
    expect(southEast.x - northWest.x).toBeLessThanOrEqual(400 + 1e-6);
    expect(southEast.y - northWest.y).toBeLessThanOrEqual(800 + 1e-6);
    expect(Math.max(southEast.x - northWest.x, (southEast.y - northWest.y) / 2)).toBeCloseTo(400, 6);
    expect(isInBounds(center, londonBox)).toBe(true);
  });

  it('gives one point the closest zoom', () => {
    const point: MapBounds = { north: 51.5, south: 51.5, east: -0.1, west: -0.1 };
    expect(fitBounds(point, viewport, { maxZoom: 16 }).zoom).toBe(16);
  });

  it('keeps the box clear of a bottom panel', () => {
    const plain = fitBounds(londonBox, viewport);
    const withPanel = fitBounds(londonBox, viewport, { insets: { bottom: 600 } });
    expect(withPanel.zoom).toBeLessThan(plain.zoom);
    expect(withPanel.center.lat).toBeLessThan(plain.center.lat);
  });
});

describe('regionViewport', () => {
  const ukGyms = Array.from({ length: 60 }, (_, index) =>
    gym(`uk-${index}`, { lat: 50.5 + (index % 8) * 0.5, lng: -4 + (index % 5) }),
  );
  const snapshot = {
    gyms: [
      ...ukGyms,
      gym('shetland', { lat: 60.2, lng: -1.2 }),
      gym('home', { homeWall: true, lat: 58.9, lng: -6 }),
      gym('paris', { countryCode: 'FR', lat: 48.86, lng: 2.35 }),
    ],
  };

  it('opens on the gyms in the device country, trimming outliers', () => {
    const box = regionViewport(snapshot, 'gb');
    expect(box).not.toBeNull();
    if (!box) {
      return;
    }
    expect(box.south).toBeLessThan(50.5);
    expect(box.north).toBeGreaterThan(54);
    expect(box.north).toBeLessThan(60.2);
    expect(box.west).toBeGreaterThan(-6);
  });

  it('never shrinks to one gym at street level', () => {
    const box = regionViewport(snapshot, 'FR');
    expect(box).not.toBeNull();
    expect((box?.north ?? 0) - (box?.south ?? 0)).toBeGreaterThanOrEqual(0.5);
  });

  it('is null for an unknown country or none', () => {
    expect(regionViewport(snapshot, 'NZ')).toBeNull();
    expect(regionViewport(snapshot, null)).toBeNull();
  });
});
