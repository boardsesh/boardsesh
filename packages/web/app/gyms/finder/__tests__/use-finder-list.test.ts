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
      gyms: SNAPSHOT,
      status: 'ready',
      cachedAt: SNAPSHOT.generatedAt,
      online: true,
      filter: {},
      selectedSlug: null,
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

  it('keeps the filter’s board type only, on the map and in the list', () => {
    const result = list({ filter: { boardTypes: ['tension'] } });
    expect(result.pins.map((gym) => gym.slug)).toEqual(['tension-wall']);
    expect(slugs(result.rows)).toEqual(['tension-wall']);
  });

  it('keeps the open gym’s pin when the filter hides it', () => {
    const result = list({ filter: { boardTypes: ['tension'] }, selectedSlug: 'near-wall' });
    expect(result.pins.map((gym) => gym.slug).sort()).toEqual(['near-wall', 'tension-wall']);
    expect(slugs(result.rows)).toEqual(['tension-wall']);
  });

  it('shows home walls only when the switch is on', () => {
    const result = list({ filter: { showHomeWalls: true } });
    expect(result.pins.map((gym) => gym.slug)).toContain('garage-board');
    expect(slugs(result.rows)).toContain('garage-board');
  });

  it('counts the Filters view over every gym in view, home walls included', () => {
    const result = list({ filter: { boardTypes: ['tension'] } });
    expect(result.gymsInView.map((gym) => gym.slug).sort()).toEqual([
      'far-wall',
      'garage-board',
      'near-wall',
      'tension-wall',
    ]);
  });

  it('says the filter, not the area, is why nothing shows', () => {
    const result = list({ filter: { boardTypes: ['moonboard'] } });
    expect(result.state.key).toBe('filteredEmpty');
    expect(result.state.actions).toContain('clearFilters');
  });

  it('lists your own gyms for the search field', () => {
    const mine = finderGym('my-garage', { lat: 51.5, lng: -0.1, homeWall: true, origin: 'mine' });
    const result = list({ gyms: snapshotOf([NEAR, mine]) });
    expect(result.yourGyms.map((gym) => gym.slug)).toEqual(['my-garage']);
  });

  describe('the searchGyms fallback', () => {
    it('says it shows the closest of a larger total, and still lists them', () => {
      const result = list({ status: 'fallback', cachedAt: null, fallbackTotal: 120 });
      expect(result.state.key).toBe('truncated');
      expect(result.state.title).toMatchObject({ params: { shown: 3, total: 120 } });
      expect(slugs(result.rows)).toEqual(['near-wall', 'tension-wall', 'far-wall']);
    });

    it('asks you to zoom in with no count when zoomed out', () => {
      const result = list({
        status: 'fallback',
        cachedAt: null,
        fallbackZoomedOut: true,
        view: { ...LONDON_VIEW, zoom: 3 },
      });
      expect(result.state.key).toBe('zoomedOut');
      expect(result.state.title).toBeNull();
      expect(result.state.body).not.toBeNull();
    });

    it('reads a failure as an error to retry, never as no gyms', () => {
      const result = list({ gyms: null, status: 'error', cachedAt: null });
      expect(result.state.key).toBe('error');
      expect(result.state.actions).toContain('retry');
      expect(result.rows).toEqual([]);
    });

    it('reads offline as offline, never as no gyms', () => {
      const result = list({ gyms: null, status: 'error', cachedAt: null, online: false });
      expect(result.state.key).toBe('offline');
    });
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
