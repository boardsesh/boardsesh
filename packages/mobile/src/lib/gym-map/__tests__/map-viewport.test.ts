import { mapPinPalette } from '@boardsesh/velvet-tokens';
import { describe, expect, it } from 'vitest';
import { type FinderGym } from '@boardsesh/gym-finder';
import {
  cameraCenterFor,
  gymsForList,
  mapMarkers,
  markersCoarsened,
  viewportForCamera,
  viewportFromCamera,
} from '../map-viewport';
import { finderGymFromSearch } from '../fallback-gyms';
import { nativeMapPins, selectedPinFill, slugFromMarkerId } from '../map-pins';

const LONDON = { lat: 51.5074, lng: -0.1278 };

function gym(slug: string, lat: number, lng: number, overrides: Partial<FinderGym> = {}): FinderGym {
  return {
    slug,
    name: slug,
    lat,
    lng,
    countryCode: 'GB',
    locality: null,
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards: [],
    boardTypes: ['kilter'],
    origin: 'snapshot',
    ...overrides,
  };
}

const view = viewportFromCamera({
  coordinates: { latitude: LONDON.lat, longitude: LONDON.lng },
  zoom: 11,
  latitudeDelta: 0.2,
  longitudeDelta: 0.4,
})!;

describe('viewportFromCamera', () => {
  it('turns a settled camera into bounds around its centre', () => {
    expect(view.bounds.north).toBeCloseTo(LONDON.lat + 0.1);
    expect(view.bounds.west).toBeCloseTo(LONDON.lng - 0.2);
    expect(view.zoom).toBe(11);
  });

  it('waits for a complete payload', () => {
    expect(viewportFromCamera({ coordinates: { latitude: 1 }, zoom: 3 })).toBeNull();
  });

  it('wraps across the antimeridian', () => {
    const pacific = viewportFromCamera({
      coordinates: { latitude: 0, longitude: 179 },
      zoom: 5,
      latitudeDelta: 4,
      longitudeDelta: 6,
    })!;
    expect(pacific.bounds.east).toBeCloseTo(-178);
    expect(pacific.bounds.west).toBeCloseTo(176);
  });

  it.each([360, 400])('keeps every gym in a world view %i degrees wide, off-centre', (longitudeDelta) => {
    const world = viewportFromCamera({
      coordinates: { latitude: 20, longitude: 30 },
      zoom: 0.5,
      latitudeDelta: 140,
      longitudeDelta,
    })!;
    expect([world.bounds.west, world.bounds.east]).toEqual([-180, 180]);
    const gyms = [gym('london', LONDON.lat, LONDON.lng), gym('denver', 39.74, -104.99), gym('tokyo', 35.68, 139.69)];
    expect(gymsForList(gyms, world, null).map((row) => row.gym.slug)).toEqual(['london', 'tokyo', 'denver']);
  });
});

describe('viewportForCamera', () => {
  it('estimates the bounds a fly will show, so the list follows it at once', () => {
    const estimate = viewportForCamera(LONDON, 11, { width: 400, height: 700 });
    expect(estimate.bounds.north).toBeGreaterThan(LONDON.lat);
    expect(estimate.bounds.south).toBeLessThan(LONDON.lat);
    expect(estimate.bounds.east - estimate.bounds.west).toBeCloseTo((400 / 256 / 2 ** 11) * 360, 3);
  });

  it('covers every longitude when the world is narrower than the map', () => {
    const world = viewportForCamera({ lat: 25, lng: 0 }, 1, { width: 600, height: 800 });
    expect([world.bounds.west, world.bounds.east]).toEqual([-180, 180]);
  });
});

describe('gymsForList', () => {
  it('lists gyms in view closest first and leaves out home walls others listed', () => {
    const gyms = [
      gym('far', 51.55, -0.12),
      gym('near', 51.508, -0.128),
      gym('home', 51.507, -0.127, { homeWall: true }),
      gym('mine', 51.509, -0.127, { homeWall: true, origin: 'mine' }),
      gym('paris', 48.85, 2.35),
    ];
    expect(gymsForList(gyms, view, LONDON).map((row) => row.gym.slug)).toEqual(['near', 'mine', 'far']);
  });

  it('applies the filter, and "Show home walls" lets home walls in', () => {
    const gyms = [
      gym('kilter', 51.508, -0.128),
      gym('tension', 51.509, -0.128, {
        boardTypes: ['tension'],
        boards: [
          {
            boardType: 'tension',
            src: 'a',
            confirmed: true,
            layoutId: 10,
            sizeId: 6,
            angleState: 'adjustable',
            fixedAngle: null,
          },
        ],
      }),
      gym('home', 51.507, -0.127, { homeWall: true }),
    ];
    const slugs = (filter: Parameters<typeof gymsForList>[3]) =>
      gymsForList(gyms, view, LONDON, filter).map((row) => row.gym.slug);
    expect(slugs({ boardTypes: ['tension'] })).toEqual(['tension']);
    expect(slugs({ showHomeWalls: true })).toEqual(['kilter', 'home', 'tension']);
  });
});

describe('mapMarkers', () => {
  it('keeps the selected gym as its own pin and notices a coarsened grid', () => {
    const crowd = Array.from({ length: 40 }, (_, index) => gym(`g${index}`, 51.5 + index * 0.0001, -0.12));
    const markers = mapMarkers(crowd, view, { selectedSlug: 'g3', coarsened: false });
    expect(markers.some((marker) => marker.id === 'p:g3')).toBe(true);
    expect(markersCoarsened(markers, 11)).toBe(false);
    // A filter hides the rest, never the gym you picked.
    const filtered = mapMarkers(crowd, view, {
      selectedSlug: 'g3',
      coarsened: false,
      filter: { boardTypes: ['tension'] },
    });
    expect(filtered.map((marker) => marker.id)).toEqual(['p:g3']);
    expect(
      markersCoarsened(
        [
          {
            kind: 'cluster',
            id: 'c:9:1:1',
            lat: 0,
            lng: 0,
            count: 2,
            members: [],
            bounds: view.bounds,
            sameSpot: false,
          },
        ],
        11,
      ),
    ).toBe(true);
  });
});

describe('cameraCenterFor', () => {
  it('moves the camera south so the target sits above the panel', () => {
    const center = cameraCenterFor(LONDON, 12, { top: 100, bottom: 400 });
    expect(center.lat).toBeLessThan(LONDON.lat);
    expect(center.lng).toBeCloseTo(LONDON.lng);
  });
});

describe('nativeMapPins', () => {
  it('draws board letters on the family fill, violet only for the selection', () => {
    const markers = mapMarkers(
      [gym('a', 51.5, -0.12, { boardTypes: ['kilter', 'tension'] }), gym('b', 51.52, -0.1)],
      view,
      {
        selectedSlug: 'b',
        coarsened: false,
      },
    );
    const pins = nativeMapPins(markers, {
      scheme: 'darkMap',
      selectedSlug: 'b',
      clusterTitle: (count) => `${count} gyms`,
    });
    const selected = pins.find((pin) => pin.id === 'p:b');
    expect(selected?.backgroundColor).toBe(selectedPinFill('darkMap'));
    expect(selected?.textColor).toBe(mapPinPalette.selectedLetters);
    const kilter = pins.find((pin) => pin.id === 'p:a');
    expect(kilter?.text).toBe('KT');
    expect(kilter?.backgroundColor).toBe(mapPinPalette.fills.kilter);
    // White is 3.87:1 on vermillion; Kilter letters take the palette's dark ink.
    expect(kilter?.textColor).toBe(mapPinPalette.letters.kilter);
    expect(kilter?.textColor).not.toBe('#FFFFFF');
    expect(slugFromMarkerId('p:a')).toBe('a');
    expect(slugFromMarkerId('c:9:1:1')).toBeNull();
  });
});

describe('finderGymFromSearch', () => {
  it('reads every fallback board as not confirmed and never keeps its angle', () => {
    const row = finderGymFromSearch({
      uuid: 'u1',
      slug: 'eustonwall',
      name: 'EustonWall',
      address: '1 Some Street, Regents Place, London',
      latitude: 51.527,
      longitude: -0.139,
      listingState: 'RUN_BY_GYM',
      boardSummaries: [
        { boardType: 'tension', angle: 40 },
        { boardType: 'kilter', angle: 40 },
        { boardType: 'spray', angle: 0 },
      ],
    });
    expect(row?.boardTypes).toEqual(['kilter', 'tension']);
    expect(row?.boards.every((board) => !board.confirmed && board.fixedAngle === null)).toBe(true);
    expect(row?.runByGym).toBe(true);
    expect(row?.locality).toBe('Regents Place, London');
    expect(
      finderGymFromSearch({
        uuid: 'u2',
        slug: null,
        name: 'x',
        address: null,
        latitude: 1,
        longitude: 1,
        listingState: 'UNCLAIMED',
        boardSummaries: [],
      }),
    ).toBeNull();
  });
});
