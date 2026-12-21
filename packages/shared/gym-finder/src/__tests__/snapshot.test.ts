import { describe, it, expect } from 'vitest';
import { decodeGymSnapshot, mergeOwnGyms, snapshotNameIndex, type DecodedGymSnapshot, type OwnGym } from '../snapshot';
import { hasPlaceableAddress, localityFromAddress } from '../finder-gym';
import { GymSnapshotFlag, type GymSnapshotV1 } from '../snapshot-types';

function wire(gyms: unknown[], boardTypes = ['kilter', 'tension', 'moonboard', 'spray']): GymSnapshotV1 {
  return { v: 1, generatedAt: '2026-12-21T09:00:00.000Z', boardTypes, gyms: gyms as GymSnapshotV1['gyms'] };
}

const euston = {
  slug: 'eustonwall',
  name: 'EustonWall Climbing Centre',
  lat: 51.52653,
  lng: -0.13868,
  cc: 'gb',
  locality: 'Regents Place, London',
  flags: GymSnapshotFlag.RUN_BY_GYM | GymSnapshotFlag.HAS_WEBSITE,
  boards: [
    [0, 1, 10, 'k', 0, 0],
    [1, 10, 6, 'a', 2, 45],
    [1, 9, 1, 'd', 1, 40],
    [2, 1, 1, 'm', 0, 40],
  ],
};

function decoded(gyms: unknown[], boardTypes?: string[]): DecodedGymSnapshot {
  const result = decodeGymSnapshot(wire(gyms, boardTypes));
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.snapshot;
}

describe('decodeGymSnapshot', () => {
  it('builds typed rows from a v1 file, parsed or as text', () => {
    for (const input of [wire([euston]), JSON.stringify(wire([euston]))]) {
      const result = decodeGymSnapshot(input);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const [gym] = result.snapshot.gyms;
      expect(gym).toMatchObject({
        slug: 'eustonwall',
        countryCode: 'GB',
        locality: 'Regents Place, London',
        runByGym: true,
        hasWebsite: true,
        homeWall: false,
        approximate: false,
        boardTypes: ['kilter', 'tension', 'moonboard'],
        origin: 'snapshot',
      });
      expect(result.snapshot.bySlug.get('eustonwall')).toBe(gym);
    }
  });

  it('keeps layout and size only for confirmed setups, and angle only for a crawl', () => {
    const [gym] = decoded([euston]).gyms;
    expect(gym.boards).toEqual([
      { boardType: 'kilter', src: 'k', confirmed: true, layoutId: 1, sizeId: 10, angleState: null, fixedAngle: null },
      { boardType: 'tension', src: 'a', confirmed: true, layoutId: 10, sizeId: 6, angleState: 'fixed', fixedAngle: 45 },
      // A default and a MoonBoard sync: the wire's layout, size and angle are dropped.
      {
        boardType: 'tension',
        src: 'd',
        confirmed: false,
        layoutId: null,
        sizeId: null,
        angleState: null,
        fixedAngle: null,
      },
      {
        boardType: 'moonboard',
        src: 'm',
        confirmed: false,
        layoutId: null,
        sizeId: null,
        angleState: null,
        fixedAngle: null,
      },
    ]);
  });

  it.each([
    [0, null],
    [-5, null],
    [42.5, 43],
    [91, null],
    [45, 45],
  ])('keeps a fixed angle of %s as %s, never 0', (angle, expected) => {
    const [gym] = decoded([{ ...euston, boards: [[1, 10, 6, 'a', 2, angle]] }]).gyms;
    expect(gym.boards[0]).toMatchObject({ angleState: 'fixed', fixedAngle: expected });
  });

  it('ignores an angle state on anything but a crawl', () => {
    const [gym] = decoded([{ ...euston, boards: [[0, 1, 10, 'k', 1, 40]] }]).gyms;
    expect(gym.boards[0].angleState).toBeNull();
  });

  it('drops spray boards even if a backend sends them', () => {
    const [gym] = decoded([
      {
        ...euston,
        boards: [
          [3, 0, 0, 'o', 0, 0],
          [0, 1, 10, 'k', 0, 0],
        ],
      },
    ]).gyms;
    expect(gym.boardTypes).toEqual(['kilter']);
  });

  it('drops and counts malformed rows, boards and repeated slugs', () => {
    const snapshot = decoded([
      euston,
      { ...euston, name: 'Again' },
      { ...euston, slug: 'no-pin', lat: null },
      { ...euston, slug: 'off-world', lat: 91 },
      { ...euston, slug: '' },
      'not a row',
      {
        ...euston,
        slug: 'bad-boards',
        boards: [[9, 0, 0, 'k', 0, 0], [0, 1], 'not a board', [0, 1, 10, 'k', 0, 0]],
      },
    ]);
    expect(snapshot.gyms.map((gym) => gym.slug)).toEqual(['bad-boards', 'eustonwall']);
    expect(snapshot.bySlug.get('eustonwall')?.name).toBe('EustonWall Climbing Centre');
    expect(snapshot.bySlug.get('bad-boards')?.boards).toHaveLength(1);
    expect(snapshot.dropped).toEqual({ rows: 5, boards: 3 });
  });

  it('reads a row from a newer backend by the v1 tolerance rules', () => {
    const future = {
      ...euston,
      slug: 'future',
      openedIn: 2027,
      flags: GymSnapshotFlag.RUN_BY_GYM | 64 | 1024,
      boards: [
        [0, 1, 10, 'k', 0, 0, 'extra', { more: true }],
        [1, 10, 6, 'z', 2, 45],
        [1, 10, 6, 'a', 9, 45],
        [3, 1, 1, 'o', 0, 0],
        [4, 1, 1, 'o', 0, 0],
        [9, 1, 1, 'o', 0, 0],
      ],
    };
    const snapshot = decoded([future], ['kilter', 'tension', 'moonboard', 'spray', 'crimpwall-2030']);
    const [gym] = snapshot.gyms;
    expect(gym).toMatchObject({ slug: 'future', runByGym: true, homeWall: false, approximate: false });
    expect(gym.boards.map((board) => [board.boardType, board.src, board.confirmed, board.angleState])).toEqual([
      ['kilter', 'k', true, null],
      // An unknown letter reads as an unconfirmed default.
      ['tension', 'd', false, null],
      // An unknown angle state reads as unknown.
      ['tension', 'a', true, null],
    ]);
    // Spray, a brand this client has not heard of, and an index past the end: skipped, gym kept.
    expect(snapshot.dropped).toEqual({ rows: 0, boards: 3 });
  });

  it('orders gyms west to east', () => {
    const snapshot = decoded([
      { ...euston, slug: 'east', lng: 10 },
      { ...euston, slug: 'west', lng: -10 },
      { ...euston, slug: 'middle', lng: 0 },
    ]);
    expect(snapshot.gyms.map((gym) => gym.slug)).toEqual(['west', 'middle', 'east']);
  });

  it('refuses anything that is not a v1 file', () => {
    expect(decodeGymSnapshot('{not json')).toEqual({ ok: false, reason: 'unreadable' });
    expect(decodeGymSnapshot(null)).toEqual({ ok: false, reason: 'unreadable' });
    expect(decodeGymSnapshot({ v: 2, generatedAt: 'x', boardTypes: [], gyms: [] })).toEqual({
      ok: false,
      reason: 'unsupported-version',
    });
  });
});

describe('mergeOwnGyms', () => {
  const base = decoded([euston, { ...euston, slug: 'neighbour', name: 'Neighbour', lat: 51.6, lng: -0.2, flags: 0 }]);
  const own = (overrides: Partial<OwnGym>): OwnGym => ({
    slug: 'mine',
    name: 'My New Gym',
    latitude: 51.55,
    longitude: -0.1,
    address: '1 Road, Camden, London',
    isPublic: true,
    isListed: true,
    listingState: 'CLIMBER_LISTED',
    boardCount: 2,
    boardTypes: ['kilter', 'tension'],
    ...overrides,
  });

  it('returns the same snapshot when you run no gyms', () => {
    expect(mergeOwnGyms(base, [])).toBe(base);
  });

  it('builds the name index once per snapshot, and anew for a merged one', () => {
    const merged = mergeOwnGyms(base, [own({})]);
    expect(snapshotNameIndex(base)).toBe(snapshotNameIndex(base));
    expect(snapshotNameIndex(merged).entries.map((entry) => entry.gym.slug)).toContain('mine');
    expect(snapshotNameIndex(base).entries.map((entry) => entry.gym.slug)).not.toContain('mine');
  });

  it('adds a gym you just created, with its setup not confirmed', () => {
    const merged = mergeOwnGyms(base, [own({})]);
    const mine = merged.bySlug.get('mine');
    expect(mine).toMatchObject({ origin: 'mine', locality: 'Camden, London', boardTypes: ['kilter', 'tension'] });
    expect(mine?.boards.every((board) => !board.confirmed && board.src === null)).toBe(true);
    expect(merged.gyms).toHaveLength(3);
  });

  it('lays your edits over a stale snapshot row and keeps its confirmed boards', () => {
    const merged = mergeOwnGyms(base, [
      own({ slug: 'eustonwall', name: 'EustonWall', listingState: 'RUN_BY_GYM', boardTypes: ['kilter', 'woods'] }),
    ]);
    const gym = merged.bySlug.get('eustonwall');
    expect(gym?.name).toBe('EustonWall');
    expect(gym?.boards.map((board) => [board.boardType, board.src])).toEqual([
      ['kilter', 'k'],
      ['woods', null],
    ]);
    expect(gym?.boardTypes).toEqual(['kilter', 'woods']);
  });

  it('takes a gym off the map once you make it private, unlisted or unpinned', () => {
    for (const change of [{ isPublic: false }, { isListed: false }, { latitude: null }]) {
      const merged = mergeOwnGyms(base, [own({ slug: 'eustonwall', ...change })]);
      expect(merged.bySlug.has('eustonwall')).toBe(false);
    }
  });

  it('rounds a home wall to 2 dp and marks a shared spot approximate', () => {
    const homeWall = mergeOwnGyms(base, [
      own({ address: null, boardCount: 1, boardTypes: ['kilter'], latitude: 51.123456 }),
    ]);
    expect(homeWall.bySlug.get('mine')).toMatchObject({ homeWall: true, lat: 51.12, lng: -0.1 });
    const stacked = mergeOwnGyms(base, [own({ latitude: 51.6, longitude: -0.2 })]);
    expect(stacked.bySlug.get('mine')?.approximate).toBe(true);
  });
});

describe('mergeOwnGyms pin rule', () => {
  // A precise neighbour on the 51.6, -0.2 spot; a home wall and a two-board listing the backend left at 2 dp;
  // two precise gyms the backend saw on one spot.
  const { APPROXIMATE, HOME_WALL } = GymSnapshotFlag;
  const base = decoded([
    { ...euston, slug: 'neighbour', name: 'Neighbour', lat: 51.60001, lng: -0.20002, flags: 0 },
    { ...euston, slug: 'garage', name: 'Garage', lat: 48.86, lng: 2.35, flags: HOME_WALL | APPROXIMATE },
    { ...euston, slug: 'loft', name: 'Loft', lat: 48.86, lng: 2.35, flags: APPROXIMATE },
    { ...euston, slug: 'twin-a', name: 'Twin A', lat: 52.20512, lng: 0.12134, flags: APPROXIMATE },
    { ...euston, slug: 'twin-b', name: 'Twin B', lat: 52.20512, lng: 0.12134, flags: APPROXIMATE },
  ]);
  const own = (overrides: Partial<OwnGym>): OwnGym => ({
    slug: 'mine',
    name: 'Mine',
    latitude: 48.856613,
    longitude: 2.352222,
    address: null,
    isPublic: true,
    isListed: true,
    listingState: 'CLIMBER_LISTED',
    boardCount: 1,
    boardTypes: ['kilter'],
    ...overrides,
  });

  it.each<[string, Partial<OwnGym>, { homeWall: boolean; approximate: boolean; lat: number; lng: number }]>([
    [
      'a place name places nothing: 2 dp',
      { address: 'Paris', boardCount: 2 },
      { homeWall: false, approximate: true, lat: 48.86, lng: 2.35 },
    ],
    [
      'one board and no address: a home wall',
      { boardCount: 1 },
      { homeWall: true, approximate: true, lat: 48.86, lng: 2.35 },
    ],
    [
      'run by the gym, no address: exact',
      { listingState: 'RUN_BY_GYM' },
      { homeWall: false, approximate: false, lat: 48.85661, lng: 2.35222 },
    ],
    [
      'a synced gym, no address: exact',
      { listingState: 'UNCLAIMED' },
      { homeWall: false, approximate: false, lat: 48.85661, lng: 2.35222 },
    ],
    [
      'a home wall that gains a house number: exact',
      { slug: 'garage', address: '12 Rue de Rivoli, Paris' },
      { homeWall: false, approximate: false, lat: 48.85661, lng: 2.35222 },
    ],
    [
      'a home wall that gains a second board: 2 dp, no label',
      { slug: 'garage', boardCount: 2 },
      { homeWall: false, approximate: true, lat: 48.86, lng: 2.35 },
    ],
    [
      'no listing state: the snapshot row stands',
      { slug: 'garage', listingState: null, address: '12 Rue de Rivoli' },
      { homeWall: true, approximate: true, lat: 48.86, lng: 2.35 },
    ],
    [
      'no board count: the snapshot label stands',
      { slug: 'garage', boardCount: null },
      { homeWall: true, approximate: true, lat: 48.86, lng: 2.35 },
    ],
    [
      'no listing state on a two-board 2 dp row: stays 2 dp',
      { slug: 'loft', listingState: null },
      { homeWall: false, approximate: true, lat: 48.86, lng: 2.35 },
    ],
  ])('%s', (_case, overrides, expected) => {
    const merged = mergeOwnGyms(base, [own(overrides)]);
    expect(merged.bySlug.get(overrides.slug ?? 'mine')).toMatchObject({ origin: 'mine', ...expected });
  });

  it.each<[string, OwnGym[], Record<string, boolean>]>([
    [
      'two of your gyms on one spot flag each other',
      [own({ address: '1 Road', latitude: 51.4 }), own({ slug: 'mine-2', address: '1 Road', latitude: 51.40001 })],
      { mine: true, 'mine-2': true },
    ],
    [
      'your gym moved onto a neighbour flags both',
      [own({ address: '1 Road', latitude: 51.60003, longitude: -0.20001 })],
      { mine: true, neighbour: true },
    ],
    [
      'a 2 dp pin never flags the precise gym it lands on',
      [own({ latitude: 51.601, longitude: -0.199 })],
      { mine: true, neighbour: false },
    ],
    [
      'a gym that leaves a shared spot: its partner keeps the flag',
      [own({ slug: 'twin-a', address: '1 Road', latitude: 52.3, longitude: 0.12134 })],
      { 'twin-a': false, 'twin-b': true },
    ],
    [
      'two of your gyms the backend saw on one spot stay approximate',
      [
        own({ slug: 'twin-a', address: '1 Road', latitude: 52.20512, longitude: 0.12134 }),
        own({ slug: 'twin-b', address: '2 Road', latitude: 52.20512, longitude: 0.12134 }),
      ],
      { 'twin-a': true, 'twin-b': true },
    ],
  ])('%s', (_case, myGyms, expected) => {
    const merged = mergeOwnGyms(base, myGyms);
    const approximate = Object.fromEntries(
      Object.keys(expected).map((slug) => [slug, merged.bySlug.get(slug)?.approximate]),
    );
    expect(approximate).toEqual(expected);
  });
});

describe('hasPlaceableAddress', () => {
  it.each<[string | null, boolean]>([
    ['12 Rue de Rivoli, Paris', true],
    ['SW1A 1AA', true],
    ['٣ شارع', true],
    ['Paris', false],
    [',', false],
    ['\u200B', false],
    ['\u200E \u200B', false],
    [null, false],
  ])('%j places the gym: %s', (address, expected) => {
    expect(hasPlaceableAddress(address)).toBe(expected);
  });
});

describe('localityFromAddress', () => {
  it('keeps the last two parts, at most 40 characters', () => {
    expect(localityFromAddress('Unit 3, 12 Long Street, Regents Place, London')).toBe('Regents Place, London');
    expect(localityFromAddress('  ')).toBeNull();
    expect(localityFromAddress(`A, ${'x'.repeat(60)}`)?.length).toBe(40);
  });
});
