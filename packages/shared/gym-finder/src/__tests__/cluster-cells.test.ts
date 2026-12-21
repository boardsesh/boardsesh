import { describe, it, expect } from 'vitest';
import { CLUSTER_CELL_PX, clusterPins, type MapMarker } from '../cluster';
import { spotCentre } from '../finder-gym';
import { projectToWorld, unprojectFromWorld, type MapBounds } from '../viewport';

type Pin = { slug: string; lat: number; lng: number };
const keyOf = (pin: Pin) => pin.slug;

/** A seeded generator, so the fixture is the same on every run and engine. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/** 3,000 gyms over central Europe: most around 30 towns, the rest spread out. */
function europe(): Pin[] {
  const random = seeded(8966);
  const towns = Array.from({ length: 30 }, () => ({ lat: 44 + random() * 9, lng: random() * 18 }));
  return Array.from({ length: 3000 }, (_, index) => {
    if (index % 5 < 3) {
      const town = towns[index % towns.length];
      const spread = () => (random() + random() + random() - 1.5) * 0.6;
      return { slug: `gym-${index}`, lat: town.lat + spread(), lng: town.lng + spread() };
    }
    return { slug: `gym-${index}`, lat: 44 + random() * 9, lng: random() * 18 };
  });
}

/** The map box a 1440×900 screen shows around `center` at `zoom`. */
function screenBounds(center: { lat: number; lng: number }, zoom: number): MapBounds {
  const middle = projectToWorld(center, zoom);
  const northWest = unprojectFromWorld({ x: middle.x - 720, y: middle.y - 450 }, zoom);
  const southEast = unprojectFromWorld({ x: middle.x + 720, y: middle.y + 450 }, zoom);
  return { north: northWest.lat, south: southEast.lat, west: northWest.lng, east: southEast.lng };
}

/** The cell `clusterPins` puts a pin in: read from its 4 dp spot centre. */
function cellOf(pin: Pin, gridZoom: number): string {
  const world = projectToWorld(spotCentre(pin.lat, pin.lng), gridZoom);
  return `${Math.floor(world.x / CLUSTER_CELL_PX)}:${Math.floor(world.y / CLUSTER_CELL_PX)}`;
}

/** How many of all the gyms sit in each cell at `gridZoom`. */
function fullCellCounts(pins: readonly Pin[], gridZoom: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pin of pins) {
    const cell = cellOf(pin, gridZoom);
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  return counts;
}

function gridZoomOf(markers: MapMarker<Pin>[]): number {
  const cluster = markers.find((marker) => marker.kind === 'cluster');
  if (!cluster) {
    throw new Error('expected at least one cluster');
  }
  return Number(cluster.id.split(':')[1]);
}

describe('clusterPins: whole cells under the marker cap', () => {
  const pins = europe();
  const zoom = 7.2;
  const centers = [0, 0.2, 0.4, 0.6].map((step) => ({ lat: 48, lng: 8 + step }));
  const runs = centers.map((center) => clusterPins({ pins, keyOf, zoom, bounds: screenBounds(center, zoom) }));

  it('coarsens the grid to fit 150 markers', () => {
    for (const markers of runs) {
      expect(markers.length).toBeLessThanOrEqual(150);
      expect(gridZoomOf(markers)).toBeLessThan(7);
    }
  });

  it("counts every gym in a cluster's cell, never part of it", () => {
    for (const markers of runs) {
      const gridZoom = gridZoomOf(markers);
      const counts = fullCellCounts(pins, gridZoom);
      for (const marker of markers) {
        if (marker.kind === 'cluster') {
          const [, , x, y] = marker.id.split(':');
          expect(marker.count, marker.id).toBe(counts.get(`${x}:${y}`));
        } else {
          expect(counts.get(cellOf(marker.pin, gridZoom)), marker.id).toBe(1);
        }
      }
    }
  });

  it('keeps each cluster count and position still across small pans', () => {
    const [first, ...panned] = runs;
    const before = new Map(first.map((marker) => [marker.id, marker]));
    for (const markers of panned) {
      expect(gridZoomOf(markers)).toBe(gridZoomOf(first));
      for (const marker of markers) {
        const earlier = before.get(marker.id);
        if (marker.kind === 'cluster' && earlier?.kind === 'cluster') {
          expect(marker.count, marker.id).toBe(earlier.count);
          expect(marker.lat).toBe(earlier.lat);
          expect(marker.lng).toBe(earlier.lng);
        }
      }
    }
  });
});

describe('clusterPins: unclustered keys (the selected gym)', () => {
  const bounds: MapBounds = { north: 51.7, south: 51.3, east: 0.3, west: -0.5 };
  const near = [
    { slug: 'selected', lat: 51.5001, lng: -0.1201 },
    { slug: 'b', lat: 51.5002, lng: -0.1202 },
    { slug: 'c', lat: 51.5003, lng: -0.1203 },
  ];

  it('draws the selected gym on its own and leaves it out of the count', () => {
    const markers = clusterPins({ pins: near, keyOf, zoom: 11, bounds, unclusteredKeys: ['selected'] });
    expect(markers.map((marker) => (marker.kind === 'pin' ? marker.id : `${marker.id}×${marker.count}`))).toEqual([
      expect.stringMatching(/^c:11:\d+:\d+×2$/),
      'p:selected',
    ]);
  });

  it('keeps the selected gym even off screen, outside the marker cap', () => {
    const far = { slug: 'far-away', lat: 55.95, lng: -3.19 };
    const markers = clusterPins({ pins: [...near, far], keyOf, zoom: 11, bounds, unclusteredKeys: ['far-away'] });
    expect(markers.map((marker) => marker.id)).toContain('p:far-away');
    expect(clusterPins({ pins: [...near, far], keyOf, zoom: 11, bounds }).map((marker) => marker.id)).not.toContain(
      'p:far-away',
    );
  });
});
