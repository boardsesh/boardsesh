import { describe, expect, it } from 'vitest';
import { deriveGymRowModel, haversineMeters, type OwnGym } from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { fallbackWithOwnGyms, finderGymFromSearch, finderGymsFromSearch } from '../fallback-gyms';
import { gymsForList, mapMarkers, viewportFromCamera } from '../map-viewport';

function row(overrides: Partial<GymFinderGym>): GymFinderGym {
  return {
    uuid: 'u',
    slug: 'garage',
    name: 'Garage wall',
    address: 'Islington, London',
    latitude: 51.5234,
    longitude: -0.1012,
    listingState: 'CLIMBER_LISTED',
    boardSummaries: [{ boardType: 'kilter', angle: 40 }],
    ...overrides,
  };
}

const ORIGIN = { lat: 51.5, lng: -0.12 };
const view = viewportFromCamera({
  coordinates: { latitude: 51.51, longitude: -0.11 },
  zoom: 12,
  latitudeDelta: 0.1,
  longitudeDelta: 0.2,
})!;

describe('finderGymFromSearch: the snapshot pin rule (gym finder privacy)', () => {
  it('rounds a home wall to 2 dp, marks it approximate and a home wall, and measures from the rounded point', () => {
    const gym = finderGymFromSearch(row({}))!;
    expect([gym.lat, gym.lng]).toEqual([51.52, -0.1]);
    expect(gym.homeWall).toBe(true);
    expect(gym.approximate).toBe(true);
    const model = deriveGymRowModel(gym, { origin: ORIGIN, units: 'metric', locale: 'en-GB', backendOrigin: null });
    expect(model.distanceMeters).toBeCloseTo(haversineMeters(ORIGIN, { lat: 51.52, lng: -0.1 }), 0);
  });

  it('fails closed without a listing state', () => {
    expect(finderGymFromSearch(row({ listingState: null as unknown as GymFinderGym['listingState'] }))?.homeWall).toBe(
      true,
    );
  });

  it.each([
    ['run by the gym', { listingState: 'RUN_BY_GYM' as const }],
    ['given a placeable address', { address: '12 Upper Street, London N1' }],
    ['listed by Boardsesh', { listingState: 'UNCLAIMED' as const }],
  ])('keeps the exact pin of a gym %s', (_label, overrides) => {
    const gym = finderGymFromSearch(row(overrides))!;
    expect([gym.lat, gym.lng]).toEqual([51.5234, -0.1012]);
    expect(gym.homeWall).toBe(false);
    expect(gym.approximate).toBe(false);
  });
});

describe('the searchGyms fallback hides home walls by default', () => {
  const gyms = finderGymsFromSearch([
    row({ slug: 'garage' }),
    row({ slug: 'climbing-centre', listingState: 'RUN_BY_GYM', latitude: 51.515, longitude: -0.11 }),
  ]);

  it('leaves them out of the list and the pins', () => {
    expect(gymsForList(gyms, view, ORIGIN).map(({ gym }) => gym.slug)).toEqual(['climbing-centre']);
    const markers = mapMarkers(gyms, view, { selectedSlug: null, coarsened: false });
    expect(markers.map((marker) => marker.id)).toEqual(['p:climbing-centre']);
  });

  it('always shows your own', () => {
    const mine: OwnGym = {
      slug: 'garage',
      name: 'Garage wall',
      latitude: 51.5234,
      longitude: -0.1012,
      address: 'Islington, London',
      isPublic: true,
      listingState: 'CLIMBER_LISTED',
      boardCount: 1,
      boardTypes: ['kilter'],
    };
    const merged = fallbackWithOwnGyms(gyms, [mine]);
    const garage = merged.find((gym) => gym.slug === 'garage');
    expect(garage?.origin).toBe('mine');
    expect(gymsForList(merged, view, ORIGIN).map(({ gym }) => gym.slug)).toContain('garage');
    expect(fallbackWithOwnGyms(gyms, undefined)).toBe(gyms);
  });
});
