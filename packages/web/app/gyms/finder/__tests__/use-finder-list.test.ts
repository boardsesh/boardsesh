import { describe, expect, it } from 'vite-plus/test';
import { renderHook } from '@testing-library/react';
import type { DecodedGymSnapshot, FinderGym } from '@boardsesh/gym-finder';
import { useFinderList } from '../use-finder-list';
import type { MapView } from '../finder-map';
import { finderBoard, finderGym } from './finder-fixtures';

function snapshotOf(gyms: FinderGym[]): DecodedGymSnapshot {
  const westToEast = [...gyms].sort((left, right) => left.lng - right.lng);
  return {
    generatedAt: '2026-12-01T00:00:00.000Z',
    gyms: westToEast,
    bySlug: new Map(westToEast.map((gym) => [gym.slug, gym])),
    dropped: { rows: 0, boards: 0 },
  };
}

const NEAR = finderGym('near-wall', { lat: 51.51, lng: -0.12 });
const FAR = finderGym('far-wall', { lat: 51.56, lng: -0.05 });
const TENSION = finderGym('tension-wall', { lat: 51.53, lng: -0.1, boards: [finderBoard('tension')] });
const HOME = finderGym('garage-board', { lat: 51.52, lng: -0.11, homeWall: true });
const PARIS = finderGym('paris-wall', { lat: 48.86, lng: 2.35 });
const SNAPSHOT = snapshotOf([NEAR, FAR, TENSION, HOME, PARIS]);

const LONDON_VIEW: MapView = {
  center: { lat: 51.51, lng: -0.12 },
  zoom: 11,
  bounds: { north: 51.7, south: 51.3, east: 0.2, west: -0.5 },
};

function list(overrides: Partial<Parameters<typeof useFinderList>[0]> = {}) {
  return renderHook(() =>
    useFinderList({
      snapshot: SNAPSHOT,
      snapshotStatus: 'ready',
      online: true,
      facet: 'all',
      view: LONDON_VIEW,
      origin: null,
      permission: 'undetermined',
      query: '',
      places: [],
      placesStatus: 'idle',
      units: 'metric',
      locale: 'en-GB',
      backendOrigin: null,
      ...overrides,
    }),
  ).result.current;
}

const slugs = (rows: { key: string }[]) => rows.map((row) => row.key);

describe('useFinderList', () => {
  it('never draws or lists a home wall', () => {
    const result = list();
    expect(result.pins.map((gym) => gym.slug)).not.toContain('garage-board');
    expect(slugs(result.rows)).not.toContain('garage-board');
  });

  it('lists the gyms in view, nearest the map centre first', () => {
    const result = list();
    expect(result.state.key).toBe('area');
    expect(slugs(result.rows)).toEqual(['near-wall', 'tension-wall', 'far-wall']);
  });

  it('sorts from your location when there is one', () => {
    const result = list({ origin: { lat: 51.56, lng: -0.05 } });
    expect(slugs(result.rows)[0]).toBe('far-wall');
    expect(result.rows[0]?.distance).not.toBeNull();
  });

  it('keeps a facet’s board type only, on the map and in the list', () => {
    const result = list({ facet: 'tension' });
    expect(result.pins.map((gym) => gym.slug)).toEqual(['tension-wall']);
    expect(slugs(result.rows)).toEqual(['tension-wall']);
  });

  it('asks you to zoom in instead of listing a continent', () => {
    const result = list({ view: { ...LONDON_VIEW, zoom: 3 } });
    expect(result.state.key).toBe('zoomedOut');
    expect(result.rows).toEqual([]);
  });

  it('points at the nearest gym when the area is empty', () => {
    const empty: MapView = {
      center: { lat: 48.5, lng: 2 },
      zoom: 11,
      bounds: { north: 48.6, south: 48.4, east: 2.2, west: 1.8 },
    };
    const result = list({ view: empty });
    expect(result.state.key).toBe('emptyArea');
    expect(result.nearest?.slug).toBe('paris-wall');
  });

  it('suggests gyms by name while you type', () => {
    const result = list({ query: 'tension' });
    expect(result.suggestions[0]).toMatchObject({ kind: 'gym' });
  });
});
