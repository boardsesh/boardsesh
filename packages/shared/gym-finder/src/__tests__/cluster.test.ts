import { describe, it, expect } from 'vitest';
import { clusterExpansion, clusterPins, type ClusterMarker, type MapMarker } from '../cluster';
import { boundsMiddle, centerForVisibleRegion, type MapBounds } from '../viewport';

type Pin = { slug: string; lat: number; lng: number };
const keyOf = (pin: Pin) => pin.slug;
const londonBox: MapBounds = { north: 51.7, south: 51.3, east: 0.3, west: -0.5 };

/** 30 gyms spread over central London, the same every run. */
const londonPins: Pin[] = Array.from({ length: 30 }, (_, index) => ({
  slug: `gym-${index}`,
  lat: 51.42 + ((index * 37) % 100) / 600,
  lng: -0.3 + ((index * 61) % 100) / 250,
}));

function summary(markers: MapMarker<Pin>[]): string[] {
  return markers.map((marker) =>
    marker.kind === 'pin' ? marker.id : `${marker.id}=${marker.members.map(keyOf).sort().join(',')}`,
  );
}

function clusters(markers: MapMarker<Pin>[]): ClusterMarker<Pin>[] {
  return markers.filter((marker): marker is ClusterMarker<Pin> => marker.kind === 'cluster');
}

describe('clusterPins', () => {
  it('draws far-apart gyms as their own pins', () => {
    const pins = [
      { slug: 'a', lat: 51.45, lng: -0.3 },
      { slug: 'b', lat: 51.55, lng: 0.1 },
    ];
    const markers = clusterPins({ pins, keyOf, zoom: 12, bounds: londonBox });
    expect(markers).toEqual([
      { kind: 'pin', id: 'p:a', lat: 51.45, lng: -0.3, pin: pins[0] },
      { kind: 'pin', id: 'p:b', lat: 51.55, lng: 0.1, pin: pins[1] },
    ]);
  });

  it('merges gyms closer than a cell into one cluster at their mean position', () => {
    const pins = [
      { slug: 'a', lat: 51.5001, lng: -0.1201 },
      { slug: 'b', lat: 51.5003, lng: -0.1203 },
    ];
    const [marker] = clusters(clusterPins({ pins, keyOf, zoom: 11, bounds: londonBox }));
    expect(marker.count).toBe(2);
    expect(marker.id).toMatch(/^c:11:\d+:\d+$/);
    expect(marker.lat).toBeCloseTo(51.5002, 6);
    expect(marker.sameSpot).toBe(false);
  });

  it('keeps cluster ids and members still across a small pan and a zoom within one level', () => {
    const before = clusterPins({ pins: londonPins, keyOf, zoom: 10.2, bounds: londonBox });
    const panned: MapBounds = { north: 51.705, south: 51.305, east: 0.31, west: -0.49 };
    const after = clusterPins({ pins: londonPins, keyOf, zoom: 10.8, bounds: panned });
    expect(clusters(before).length).toBeGreaterThan(0);
    expect(summary(after)).toEqual(summary(before));
  });

  it('regroups when the whole zoom level changes', () => {
    const level10 = clusterPins({ pins: londonPins, keyOf, zoom: 10.9, bounds: londonBox });
    const level11 = clusterPins({ pins: londonPins, keyOf, zoom: 11, bounds: londonBox });
    expect(clusters(level10).every((marker) => marker.id.startsWith('c:10:'))).toBe(true);
    expect(clusters(level11).every((marker) => marker.id.startsWith('c:11:'))).toBe(true);
  });

  it('accounts for every gym in view exactly once', () => {
    const markers = clusterPins({ pins: londonPins, keyOf, zoom: 10, bounds: londonBox });
    const drawn = markers.flatMap((marker) => (marker.kind === 'pin' ? [marker.pin] : marker.members));
    expect(drawn.map(keyOf).sort()).toEqual(londonPins.map(keyOf).sort());
  });

  it('leaves out gyms more than a cell outside the view', () => {
    const pins = [...londonPins, { slug: 'manchester', lat: 53.48, lng: -2.24 }];
    const markers = clusterPins({ pins, keyOf, zoom: 10, bounds: londonBox });
    expect(summary(markers).join()).not.toContain('manchester');
  });

  it('coarsens the grid until the markers fit', () => {
    const grid: Pin[] = [];
    for (let row = 0; row < 25; row += 1) {
      for (let column = 0; column < 25; column += 1) {
        grid.push({ slug: `g-${row}-${column}`, lat: 51.31 + row * 0.015, lng: -0.49 + column * 0.03 });
      }
    }
    const markers = clusterPins({ pins: grid, keyOf, zoom: 14, bounds: londonBox, maxMarkers: 150 });
    expect(markers.length).toBeLessThanOrEqual(150);
    expect(markers.reduce((sum, marker) => sum + (marker.kind === 'pin' ? 1 : marker.count), 0)).toBe(625);
  });

  it('keeps gyms on one spot together at every zoom', () => {
    const stacked = Array.from({ length: 5 }, (_, index) => ({ slug: `bristol-${index}`, lat: 51.4545, lng: -2.5879 }));
    const bounds: MapBounds = { north: 51.5, south: 51.4, east: -2.5, west: -2.7 };
    for (const zoom of [8, 14, 20]) {
      const [marker] = clusters(clusterPins({ pins: stacked, keyOf, zoom, bounds }));
      expect(marker.count).toBe(5);
      expect(marker.sameSpot).toBe(true);
    }
  });

  // Two gyms on one 4 dp spot that a cell edge runs between at zoom 18 (the Codex example).
  const straddling = [
    { slug: 'left', lat: 51.4545, lng: -2.58797 },
    { slug: 'right', lat: 51.4545, lng: -2.58796 },
  ];
  const bristolBox: MapBounds = { north: 51.5, south: 51.4, east: -2.5, west: -2.7 };

  it.each([18, 20, 22])('keeps one spot in one cluster where a cell edge runs through it (zoom %s)', (zoom) => {
    const markers = clusterPins({ pins: straddling, keyOf, zoom, bounds: bristolBox });
    expect(summary(markers)).toEqual([expect.stringMatching(new RegExp(`^c:${zoom}:\\d+:\\d+=left,right$`))]);
    const [cluster] = clusters(markers);
    expect(cluster.sameSpot).toBe(true);
    expect(clusterExpansion(cluster, { zoom, viewport: { width: 400, height: 800 } })).toEqual({
      kind: 'list',
      members: straddling,
    });
  });

  it('draws a gym alone on its spot at its own position', () => {
    const [left] = straddling;
    for (const zoom of [12, 18, 22]) {
      expect(clusterPins({ pins: [left], keyOf, zoom, bounds: bristolBox })).toEqual([
        { kind: 'pin', id: 'p:left', lat: left.lat, lng: left.lng, pin: left },
      ]);
    }
  });

  it('works across the antimeridian', () => {
    const pins = [
      { slug: 'west-of-line', lat: -17.8, lng: 179.9 },
      { slug: 'east-of-line', lat: -17.8, lng: -179.9 },
      { slug: 'elsewhere', lat: -17.8, lng: 0 },
    ];
    const bounds: MapBounds = { north: -10, south: -25, west: 175, east: -175 };
    const keys = summary(clusterPins({ pins, keyOf, zoom: 9, bounds }));
    expect(keys).toEqual(['p:east-of-line', 'p:west-of-line']);
  });
});

describe('clusterExpansion', () => {
  const viewport = { width: 400, height: 800 };

  it('flies to fit the members, at least one level closer', () => {
    const pins = [
      { slug: 'a', lat: 51.5001, lng: -0.1201 },
      { slug: 'b', lat: 51.5003, lng: -0.1203 },
    ];
    const [cluster] = clusters(clusterPins({ pins, keyOf, zoom: 11, bounds: londonBox }));
    const expansion = clusterExpansion(cluster, { zoom: 11, viewport });
    expect(expansion.kind).toBe('zoom');
    if (expansion.kind === 'zoom') {
      expect(expansion.camera.zoom).toBeGreaterThanOrEqual(12);
      expect(expansion.camera.zoom).toBeLessThanOrEqual(18);
      expect(expansion.camera.center.lat).toBeCloseTo(51.5002, 4);
    }
  });

  it('offsets for the insets once, at the zoom it flies to, and hands back the bare middle', () => {
    // One cell apart at zoom 6, on a small map: the fit asks for less than one level closer, so the zoom is bumped.
    const pins = [
      { slug: 'a', lat: 51.5, lng: -1.3 },
      { slug: 'b', lat: 51.5, lng: -0.1 },
    ];
    const insets = { top: 60, bottom: 80 };
    const [cluster] = clusters(clusterPins({ pins, keyOf, zoom: 6, bounds: londonBox }));
    const expansion = clusterExpansion(cluster, { zoom: 6, viewport: { width: 160, height: 400 }, insets });
    if (expansion.kind !== 'zoom') {
      throw new Error('expected a zoom');
    }
    expect(expansion.camera.zoom).toBe(7);
    expect(expansion.target).toEqual(boundsMiddle(cluster.bounds));
    expect(expansion.camera.center).toEqual(centerForVisibleRegion({ target: expansion.target, zoom: 7, insets }));
  });

  it('lists gyms that share a spot instead of zooming', () => {
    const stacked = Array.from({ length: 3 }, (_, index) => ({ slug: `s-${index}`, lat: 51.4545, lng: -2.5879 }));
    const bounds: MapBounds = { north: 51.5, south: 51.4, east: -2.5, west: -2.7 };
    const [cluster] = clusters(clusterPins({ pins: stacked, keyOf, zoom: 12, bounds }));
    expect(clusterExpansion(cluster, { zoom: 12, viewport })).toEqual({ kind: 'list', members: stacked });
  });

  it('lists the members once the map cannot zoom further', () => {
    const pins = [
      { slug: 'a', lat: 51.50001, lng: -0.12001 },
      { slug: 'b', lat: 51.50009, lng: -0.12009 },
    ];
    const [cluster] = clusters(clusterPins({ pins, keyOf, zoom: 18, bounds: londonBox }));
    expect(clusterExpansion(cluster, { zoom: 18, viewport }).kind).toBe('list');
  });
});
