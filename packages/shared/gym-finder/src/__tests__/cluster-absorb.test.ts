import { describe, expect, it } from 'vitest';
import { absorbNearbyPins, clusterPins, type MapMarker } from '../cluster';

type Gym = { slug: string; lat: number; lng: number };

const LONDON_WEST: Gym[] = [
  { slug: 'west-a', lat: 51.52, lng: -0.14 },
  { slug: 'west-b', lat: 51.5, lng: -0.1 },
  { slug: 'west-c', lat: 51.47, lng: -0.2 },
];
// East of the Greenwich meridian: a different grid cell at zoom 4.
const STRATFORD: Gym = { slug: 'stratford', lat: 51.54, lng: 0.01 };
const PARIS: Gym = { slug: 'paris', lat: 48.86, lng: 2.35 };

const ZOOM = 4.3;
const BOUNDS = { north: 60, south: 40, east: 15, west: -15 };
const keyOf = (gym: Gym) => gym.slug;

function markers(gyms: Gym[], unclusteredKeys: string[] = []): MapMarker<Gym>[] {
  return clusterPins({ pins: gyms, keyOf, zoom: ZOOM, bounds: BOUNDS, unclusteredKeys });
}

describe('absorbNearbyPins', () => {
  it('starts from a lone pin beside a cluster where a cell edge splits the town', () => {
    const before = markers([...LONDON_WEST, STRATFORD]);
    expect(before.map((marker) => (marker.kind === 'cluster' ? marker.count : marker.pin.slug))).toEqual([
      3,
      'stratford',
    ]);
  });

  it('folds that pin into the cluster, keeping its id', () => {
    const before = markers([...LONDON_WEST, STRATFORD, PARIS]);
    const clusterId = before.find((marker) => marker.kind === 'cluster')?.id;
    const after = absorbNearbyPins(before, { zoom: ZOOM, keyOf });
    const cluster = after.find((marker) => marker.kind === 'cluster');
    expect(cluster?.kind === 'cluster' && cluster.count).toBe(4);
    expect(cluster?.id).toBe(clusterId);
    expect(cluster?.kind === 'cluster' && cluster.bounds.east).toBeCloseTo(0.01, 6);
    // Paris is far from any cluster and stays a pin.
    expect(
      after.filter((marker) => marker.kind === 'pin').map((marker) => marker.kind === 'pin' && marker.pin.slug),
    ).toEqual(['paris']);
  });

  it('never folds the selected gym', () => {
    const before = markers([...LONDON_WEST, STRATFORD]);
    const after = absorbNearbyPins(before, { zoom: ZOOM, keyOf, keepKeys: ['stratford'] });
    expect(after).toEqual(before);
  });

  it('leaves pins alone at a zoom where they sit apart', () => {
    const close = clusterPins({ pins: [...LONDON_WEST, STRATFORD], keyOf, zoom: 12, bounds: BOUNDS });
    expect(absorbNearbyPins(close, { zoom: 12, keyOf })).toEqual(close);
  });
});
