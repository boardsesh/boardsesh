// "Search all listings" (verdict §4.1): the server's text search reaches other
// climbers' home walls, labelled "Home wall", and gyms without a pin.
import { describe, expect, it } from 'vitest';
import {
  GYM_FINDER_COPY,
  haversineMeters,
  type DecodedGymSnapshot,
  type FinderGym,
  type GymModelContext,
} from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { allListingsMessage, allListingsResult } from '../all-listings';

const ORIGIN = { lat: 51.5, lng: -0.12 };
const CONTEXT: GymModelContext = { origin: ORIGIN, units: 'metric', locale: 'en-GB', backendOrigin: null };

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

// The snapshot's copy of a home wall: rounded to 2 dp and flagged (§4.1 rule 4).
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

// The server answers with the exact point the snapshot rounded.
const EXACT_SHED = result('sams-shed', "Sam's shed", { latitude: 51.5234, longitude: -0.1012 });
const FAR = result('far-wall', 'Far Wall', { latitude: 51.6, longitude: -0.12 });
const PINLESS = result('pinless', 'Pinless Boulders', null);

describe('allListingsResult', () => {
  const answer = { gyms: [PINLESS, FAR, EXACT_SHED, EXACT_SHED], totalCount: 4 };

  it('labels a home wall from the snapshot and keeps each listing once', () => {
    const { rows } = allListingsResult(answer, SNAPSHOT, CONTEXT);
    const shed = rows.find((row) => row.key === 'sams-shed');
    expect(rows).toHaveLength(3);
    expect(shed?.footer).toEqual([expect.objectContaining({ key: GYM_FINDER_COPY.row.homeWall })]);
  });

  it("measures a home wall from the snapshot's rounded point, never the server's exact one", () => {
    const shed = allListingsResult(answer, SNAPSHOT, CONTEXT).rows.find((row) => row.key === 'sams-shed');
    const rounded = haversineMeters(ORIGIN, { lat: 51.52, lng: -0.1 });
    const exact = haversineMeters(ORIGIN, { lat: 51.5234, lng: -0.1012 });
    expect(Math.abs(rounded - exact)).toBeGreaterThan(100);
    expect(shed?.distanceMeters).toBe(rounded);
  });

  it('rounds and labels a home wall the snapshot lacks, and measures from the rounded point', () => {
    const garage = { ...result('garage', 'Garage wall', { latitude: 51.5234, longitude: -0.1012 }), address: null };
    const { rows } = allListingsResult(
      { gyms: [{ ...garage, listingState: 'CLIMBER_LISTED' }], totalCount: 1 },
      null,
      CONTEXT,
    );
    expect(rows[0].footer).toEqual([expect.objectContaining({ key: GYM_FINDER_COPY.row.homeWall })]);
    expect(rows[0].distanceMeters).toBe(haversineMeters(ORIGIN, { lat: 51.52, lng: -0.1 }));
  });

  it('lists nearest first and gyms without a pin last, with no distance', () => {
    const { rows } = allListingsResult(answer, SNAPSHOT, CONTEXT);
    expect(rows.map((row) => row.key)).toEqual(['sams-shed', 'far-wall', 'pinless']);
    expect(rows[2].distanceMeters).toBeNull();
  });

  it("keeps the server's order without a location", () => {
    const { rows } = allListingsResult(answer, SNAPSHOT, { ...CONTEXT, origin: null });
    expect(rows.map((row) => row.key)).toEqual(['pinless', 'far-wall', 'sams-shed']);
  });

  it("opens each row's gym page by its uuid", () => {
    const { uuidByKey } = allListingsResult(answer, null, CONTEXT);
    expect(uuidByKey.get('pinless')).toBe('uuid-pinless');
    expect(uuidByKey.get('sams-shed')).toBe('uuid-sams-shed');
  });

  // `searchGyms` sends listings that have no slug yet (Codex on #8999).
  const SLUGLESS = { ...result('', 'No Slug Boulders', { latitude: 51.51, longitude: -0.12 }), uuid: 'uuid-noslug' };

  it('lists a listing without a slug, keyed and opened by its uuid', () => {
    const { rows, uuidByKey } = allListingsResult({ gyms: [SLUGLESS], totalCount: 1 }, SNAPSHOT, CONTEXT);
    expect(rows.map((row) => [row.key, row.name])).toEqual([['uuid-noslug', 'No Slug Boulders']]);
    expect(uuidByKey.get('uuid-noslug')).toBe('uuid-noslug');
    expect(allListingsMessage('ready', rows.length, 'no slug')).toBeNull();
  });

  it('sorts listings with and without a slug together, once per uuid', () => {
    const mixed = { gyms: [PINLESS, SLUGLESS, FAR, SLUGLESS, EXACT_SHED], totalCount: 5 };
    const { rows } = allListingsResult(mixed, SNAPSHOT, CONTEXT);
    expect(rows.map((row) => row.key)).toEqual(['uuid-noslug', 'sams-shed', 'far-wall', 'pinless']);
  });

  it('says how many the server matched only when it sent fewer', () => {
    expect(allListingsResult(answer, null, CONTEXT).total).toBeNull();
    expect(allListingsResult({ gyms: [FAR], totalCount: 72 }, null, CONTEXT).total).toBe(72);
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

  it('says "Showing 50 of 72" when the server matched more than it sent', () => {
    const capped = allListingsMessage('ready', 50, 'boulder', 72);
    expect(capped?.title).toEqual({
      key: GYM_FINDER_COPY.state.allListingsTruncated,
      params: { shown: 50, total: 72 },
    });
    expect(capped?.actions).toEqual([]);
  });
});
