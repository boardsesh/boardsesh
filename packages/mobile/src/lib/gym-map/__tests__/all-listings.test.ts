// "Search all listings" (verdict §4.1): the server's text search reaches other
// climbers' home walls, labelled "Home wall", and gyms without a pin.
import { describe, expect, it } from 'vitest';
import { GYM_FINDER_COPY, type DecodedGymSnapshot, type FinderGym, type GymModelContext } from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { allListingsMessage, allListingsResult } from '../all-listings';

const CONTEXT: GymModelContext = {
  origin: { lat: 51.5, lng: -0.12 },
  units: 'metric',
  locale: 'en-GB',
  backendOrigin: null,
};

function result(slug: string, name: string, pin: { latitude: number; longitude: number } | null): GymFinderGym {
  return {
    uuid: `uuid-${slug}`,
    slug,
    name,
    address: 'London',
    latitude: pin?.latitude ?? null,
    longitude: pin?.longitude ?? null,
    listingState: 'UNCLAIMED',
    boardSummaries: [{ boardType: 'kilter', angle: 40 }],
  } as GymFinderGym;
}

const SHED: FinderGym = {
  slug: 'sams-shed',
  name: "Sam's shed",
  lat: 51.52,
  lng: -0.1,
  countryCode: 'GB',
  locality: 'London',
  runByGym: false,
  homeWall: true,
  approximate: true,
  hasWebsite: false,
  logoPath: null,
  boards: [],
  boardTypes: ['kilter'],
  origin: 'snapshot',
};
const SNAPSHOT: DecodedGymSnapshot = {
  generatedAt: '2026-12-22T10:00:00Z',
  gyms: [SHED],
  bySlug: new Map([[SHED.slug, SHED]]),
  dropped: { rows: 0, boards: 0 },
};

describe('allListingsResult', () => {
  const results = [
    result('sams-shed', "Sam's shed", { latitude: 51.52, longitude: -0.1 }),
    result('pinless', 'Pinless Boulders', null),
    result('sams-shed', "Sam's shed", { latitude: 51.52, longitude: -0.1 }),
  ];

  it('labels a home wall from the snapshot and keeps each listing once', () => {
    const { rows } = allListingsResult(results, SNAPSHOT, CONTEXT);
    expect(rows.map((row) => row.key)).toEqual(['sams-shed', 'pinless']);
    expect(rows[0].footer).toEqual([expect.objectContaining({ key: GYM_FINDER_COPY.row.homeWall })]);
  });

  it('lists a gym without a pin, with no distance', () => {
    const { rows } = allListingsResult(results, SNAPSHOT, CONTEXT);
    expect(rows[1].distanceMeters).toBeNull();
    expect(rows[0].distanceMeters).not.toBeNull();
  });

  it("opens each row's gym page by its uuid", () => {
    const { uuidByKey } = allListingsResult(results, null, CONTEXT);
    expect(uuidByKey.get('pinless')).toBe('uuid-pinless');
    expect(uuidByKey.get('sams-shed')).toBe('uuid-sams-shed');
  });
});

describe('allListingsMessage', () => {
  it('says loading, offers Retry after a failure, and Add your gym when the server has none', () => {
    expect(allListingsMessage('loading', 0, 'xyzzy')?.key).toBe('loading');
    expect(allListingsMessage('error', 0, 'xyzzy')?.actions).toEqual(['retry']);
    const none = allListingsMessage('ready', 0, 'xyzzy');
    expect(none?.title).toEqual({ key: GYM_FINDER_COPY.state.allListingsEmpty, params: { query: 'xyzzy' } });
    expect(none?.actions).toEqual(['addGym']);
    expect(allListingsMessage('ready', 2, 'xyzzy')).toBeNull();
  });
});
