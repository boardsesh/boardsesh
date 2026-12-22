import { describe, expect, it } from 'vite-plus/test';
import { nearestWorldCopy, wrapViewBounds } from '../map-bounds';

const ROW = { north: 10, south: -30 };

describe('wrapViewBounds', () => {
  it('leaves a view that does not cross the antimeridian as it is', () => {
    expect(wrapViewBounds({ ...ROW, west: -10, east: 30 })).toEqual({ ...ROW, west: -10, east: 30 });
  });

  it('turns a crossing Leaflet reports unwrapped into west > east, from either side', () => {
    expect(wrapViewBounds({ ...ROW, west: 170, east: 190 })).toEqual({ ...ROW, west: 170, east: -170 });
    expect(wrapViewBounds({ ...ROW, west: -190, east: -170 })).toEqual({ ...ROW, west: 170, east: -170 });
  });

  it('wraps a view panned a whole world round', () => {
    expect(wrapViewBounds({ ...ROW, west: 350, east: 390 })).toEqual({ ...ROW, west: -10, east: 30 });
  });

  it('spans −180…180 for a view a world wide or wider, so its edges never meet', () => {
    expect(wrapViewBounds({ ...ROW, west: -190, east: 170 })).toEqual({ ...ROW, west: -180, east: 180 });
    expect(wrapViewBounds({ ...ROW, west: -300, east: 300 })).toEqual({ ...ROW, west: -180, east: 180 });
  });
});

describe('nearestWorldCopy', () => {
  it('moves a longitude across the antimeridian to the camera’s side', () => {
    expect(nearestWorldCopy(-171.76, 180)).toBeCloseTo(188.24);
    expect(nearestWorldCopy(178.44, -175)).toBeCloseTo(-181.56);
  });

  it('leaves a longitude already in the camera’s copy alone', () => {
    expect(nearestWorldCopy(-171.76, 0)).toBe(-171.76);
    expect(nearestWorldCopy(178.44, 180)).toBe(178.44);
  });
});
