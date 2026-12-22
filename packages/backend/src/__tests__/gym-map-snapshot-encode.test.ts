import { describe, expect, it } from 'vite-plus/test';
import {
  AngleState,
  GymSnapshotFlag,
  decodeGymSnapshot,
  decodeSnapshotBoard,
  hasGymFlag,
  isGymSnapshotV1,
} from '@boardsesh/gym-finder';
import { QUANTUM_BOARD_FLAG } from '@boardsesh/board-config/capabilities';
import { classifyBoardSetupSource, type BoardSetupSourceFacts } from '../lib/board-setup-source';
import { encodeGymMapSnapshot } from '../lib/gym-map-snapshot/encode';
import type { GymMapBoardRow, GymMapGymRow } from '../lib/gym-map-snapshot/query';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';

const PERSON = 'person-1';

function gym(id: number, overrides: Partial<GymMapGymRow> = {}): GymMapGymRow {
  return {
    id,
    slug: `gym-${id}`,
    name: `Gym ${id}`,
    latitude: 51.123456,
    longitude: -0.987654,
    address: '1 Climb Street, Sydney, Australia',
    personListed: false,
    runByGym: false,
    hasWebsite: false,
    logoUrl: null,
    ...overrides,
  };
}

function board(gymId: number, overrides: Partial<GymMapBoardRow> = {}): GymMapBoardRow {
  return {
    gymId,
    boardType: 'kilter',
    ownerId: SYSTEM_BOARD_OWNER_ID,
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    isAngleAdjustable: true,
    hasKilterSource: true,
    hasAuroraWallSource: false,
    gymWallsCrawled: false,
    syncFrozen: false,
    ...overrides,
  };
}

function encode(gyms: GymMapGymRow[], boards: GymMapBoardRow[], flags: Record<string, boolean> = {}) {
  return encodeGymMapSnapshot({ gyms, boards, visibilityFlags: flags, generatedAt: '2026-12-21T00:00:00.000Z' });
}

describe('classifyBoardSetupSource', () => {
  // The hourly pin sync's Tension guess (resolveDefaultAuroraLocationConfig).
  const tensionDefault = { layoutId: 10, sizeId: 6, setIds: '12,13', angle: 40, isAngleAdjustable: true };
  const facts = (overrides: Partial<BoardSetupSourceFacts>): BoardSetupSourceFacts => ({
    boardType: 'tension',
    ownerId: SYSTEM_BOARD_OWNER_ID,
    ...tensionDefault,
    hasKilterSource: false,
    hasAuroraWallSource: false,
    gymWallsCrawled: false,
    syncFrozen: false,
    ...overrides,
  });

  it.each([
    ['k', { boardType: 'kilter', hasKilterSource: true, ownerId: PERSON }],
    ['a', { hasAuroraWallSource: true }],
    ['a', { hasAuroraWallSource: true, ownerId: PERSON }],
    ['a', { gymWallsCrawled: true, layoutId: 11 }],
    ['a', { gymWallsCrawled: true, angle: 45, isAngleAdjustable: false }],
    ['d', { gymWallsCrawled: true }],
    ['d', { gymWallsCrawled: true, setIds: '13, 12' }],
    // A person's correction freezes the row; it is not an Aurora reading.
    ['d', { gymWallsCrawled: true, angle: 45, syncFrozen: true }],
    ['d', { gymWallsCrawled: true, layoutId: 11, isAngleAdjustable: false, syncFrozen: true }],
    ['a', { hasAuroraWallSource: true, syncFrozen: true }],
    ['d', { layoutId: 11 }],
    ['d', {}],
    ['o', { ownerId: PERSON }],
    ['o', { ownerId: PERSON, gymWallsCrawled: true, layoutId: 11 }],
    ['o', { boardType: 'kilter', ownerId: PERSON }],
    ['d', { boardType: 'kilter', gymWallsCrawled: true, layoutId: 8 }],
    ['m', { boardType: 'moonboard', hasAuroraWallSource: true }],
    ['o', { boardType: 'moonboard', ownerId: PERSON }],
  ] as const)('%s for %o', (expected, overrides) => {
    expect(classifyBoardSetupSource(facts(overrides))).toBe(expected);
  });
});

describe('encodeGymMapSnapshot', () => {
  it('writes the v1 envelope with board types in catalogue order', () => {
    const snapshot = encode(
      [gym(1)],
      [board(1, { boardType: 'moonboard', hasKilterSource: false }), board(1, { boardType: 'kilter' })],
    );
    expect(isGymSnapshotV1(snapshot)).toBe(true);
    expect(snapshot.boardTypes).toEqual(['kilter', 'moonboard']);
    expect(snapshot.gyms[0].boards).toEqual([
      [1, 0, 0, 'm', AngleState.UNKNOWN, 0],
      [0, 1, 10, 'k', AngleState.UNKNOWN, 0],
    ]);
  });

  it('sends layout and size only for k, a and o, and angle words only for a', () => {
    const tension = { boardType: 'tension', hasKilterSource: false, layoutId: 10, sizeId: 6 };
    const snapshot = encode(
      [gym(1)],
      [
        board(1, { ...tension, hasAuroraWallSource: true, isAngleAdjustable: false, angle: 45 }),
        board(1, { ...tension, hasAuroraWallSource: true, isAngleAdjustable: true, angle: 30 }),
        board(1, { ...tension, ownerId: PERSON, angle: 25 }),
        board(1, { ...tension }),
      ],
    );
    expect(snapshot.gyms[0].boards).toEqual([
      [0, 10, 6, 'a', AngleState.FIXED, 45],
      [0, 10, 6, 'a', AngleState.ADJUSTABLE, 0],
      [0, 10, 6, 'o', AngleState.UNKNOWN, 0],
      [0, 0, 0, 'd', AngleState.UNKNOWN, 0],
    ]);
  });

  it.each([
    [45, 45],
    [44.6, 45],
    [90, 90],
    // The sync's stand-in for a wall that reported 0 or nothing: fixed, no number.
    [40, 0],
    [40.4, 0],
    [0, 0],
    [-5, 0],
    [95, 0],
    [Number.NaN, 0],
  ])('writes a fixed crawled angle of %s as %s', (angle, wireAngle) => {
    const crawled = {
      boardType: 'tension',
      hasKilterSource: false,
      hasAuroraWallSource: true,
      isAngleAdjustable: false,
    };
    const [entry] = encode([gym(1)], [board(1, { ...crawled, angle })]).gyms[0].boards;
    expect(entry.slice(4)).toEqual([AngleState.FIXED, wireAngle]);
  });

  it.each([40, 45])('sends an adjustable crawled wall at %s° as adjustable with no number', (angle) => {
    const adjustable = {
      boardType: 'tension',
      hasKilterSource: false,
      hasAuroraWallSource: true,
      isAngleAdjustable: true,
    };
    const [entry] = encode([gym(1)], [board(1, { ...adjustable, angle })]).gyms[0].boards;
    expect(entry.slice(4)).toEqual([AngleState.ADJUSTABLE, 0]);
  });

  it('writes six-entry tuples the shared v1 reader takes at face value', () => {
    const crawled = {
      boardType: 'tension',
      hasKilterSource: false,
      hasAuroraWallSource: true,
      layoutId: 10,
      sizeId: 6,
    };
    const snapshot = encode([gym(1)], [board(1), board(1, { ...crawled, isAngleAdjustable: false, angle: 45 })]);
    const decoded = snapshot.gyms[0].boards.map((entry) => {
      expect(entry).toHaveLength(6);
      return decodeSnapshotBoard(entry, snapshot.boardTypes, () => true);
    });
    expect(decoded).toEqual([
      { boardType: 'kilter', layoutId: 1, sizeId: 10, src: 'k', angleState: AngleState.UNKNOWN, angle: undefined },
      { boardType: 'tension', layoutId: 10, sizeId: 6, src: 'a', angleState: AngleState.FIXED, angle: 45 },
    ]);
  });

  it('collapses repeated unconfirmed entries but keeps every confirmed board', () => {
    const moon = { boardType: 'moonboard', hasKilterSource: false };
    const snapshot = encode([gym(1)], [board(1, moon), board(1, moon), board(1), board(1)]);
    expect(snapshot.gyms[0].boards).toEqual([
      [1, 0, 0, 'm', 0, 0],
      [0, 1, 10, 'k', 0, 0],
      [0, 1, 10, 'k', 0, 0],
    ]);
  });

  it('drops spray boards and types or setups an anonymous visitor is not offered', () => {
    const gated = board(1, { boardType: 'quantum', hasKilterSource: false, ownerId: PERSON });
    const spray = board(1, { boardType: 'spray', hasKilterSource: false, ownerId: PERSON });
    const unknownType = board(1, { boardType: 'not-a-board', hasKilterSource: false });
    const snapshot = encode([gym(1)], [gated, spray, unknownType, board(1)], { [QUANTUM_BOARD_FLAG]: false });
    expect(snapshot.boardTypes).toEqual(['kilter']);
    expect(snapshot.gyms[0].boards).toHaveLength(1);
  });

  it('flags a climber-listed, addressless one-board listing as a home wall and rounds it to 2 dp', () => {
    const home = gym(1, { personListed: true, address: '  ', latitude: 51.507351, longitude: -0.127758 });
    const [row] = encode([home], [board(1, { ownerId: PERSON, hasKilterSource: false })]).gyms;
    expect(row.flags).toBe(GymSnapshotFlag.HOME_WALL | GymSnapshotFlag.APPROXIMATE);
    expect([row.lat, row.lng]).toEqual([51.51, -0.13]);
    expect([row.locality, row.cc]).toEqual([null, null]);
  });

  it.each([
    ['no listed board', 0, false],
    ['a second listed board', 2, false],
    ['three listed boards', 3, false],
  ])('rounds an addressless person listing with %s to 2 dp all the same', (_label, boardCount, homeWall) => {
    const listing = gym(1, { personListed: true, address: null });
    const boards = Array.from({ length: boardCount }, () => board(1, { ownerId: PERSON }));
    const [row] = encode([listing], boards).gyms;
    expect(hasGymFlag(row.flags, GymSnapshotFlag.HOME_WALL)).toBe(homeWall);
    expect(hasGymFlag(row.flags, GymSnapshotFlag.APPROXIMATE)).toBe(true);
    expect([row.lat, row.lng]).toEqual([51.12, -0.99]);
  });

  it.each([
    ['Paris', 'Paris'],
    [',', null],
    ['\u200B', null],
    ['Bristol, United Kingdom', 'United Kingdom'],
  ])('rounds a person listing whose address %j places nothing', (address, locality) => {
    const [row] = encode([gym(1, { personListed: true, address })], [board(1, { ownerId: PERSON })]).gyms;
    expect(hasGymFlag(row.flags, GymSnapshotFlag.APPROXIMATE)).toBe(true);
    expect([row.lat, row.lng]).toEqual([51.12, -0.99]);
    expect(row.locality).toBe(locality);
  });

  it.each([
    ['a numbered street address', { personListed: true, address: '12 High St' }],
    ['an address with a postcode', { personListed: true, address: 'High St, Bristol BS1 4DJ, United Kingdom' }],
    ['a synced listing', { personListed: false, address: null }],
    ['a run-by-gym listing without an address', { personListed: true, runByGym: true, address: null }],
  ])('keeps 5 dp, no home-wall label and no approximate flag for %s', (_label, overrides) => {
    const [row] = encode([gym(1, overrides)], [board(1)]).gyms;
    expect(hasGymFlag(row.flags, GymSnapshotFlag.HOME_WALL)).toBe(false);
    expect(hasGymFlag(row.flags, GymSnapshotFlag.APPROXIMATE)).toBe(false);
    expect([row.lat, row.lng]).toEqual([51.12346, -0.98765]);
  });

  it('counts spray and gated boards toward the home-wall rule even though it drops them', () => {
    const home = gym(1, { personListed: true, address: null });
    const spray = board(1, { boardType: 'spray', hasKilterSource: false, ownerId: PERSON });
    const [row] = encode([home], [spray, board(1, { ownerId: PERSON })]).gyms;
    expect(hasGymFlag(row.flags, GymSnapshotFlag.HOME_WALL)).toBe(false);
    expect(row.boards).toHaveLength(1);
  });

  it('flags gyms that share 4 dp coordinates as approximate, and only those', () => {
    const snapshot = encode(
      [
        gym(1, { latitude: 51.45401, longitude: -2.58791 }),
        gym(2, { latitude: 51.45402, longitude: -2.58789 }),
        gym(3, { latitude: 51.45449, longitude: -2.58791 }),
      ],
      [],
    );
    expect(snapshot.gyms.map((row) => hasGymFlag(row.flags, GymSnapshotFlag.APPROXIMATE))).toEqual([true, true, false]);
  });

  it('flags rounded pins approximate but leaves them out of the count, so a precise neighbour is not flagged', () => {
    const point = { latitude: 51.45401, longitude: -2.58791 };
    const snapshot = encode(
      [
        gym(1, { ...point, personListed: true, address: null }),
        gym(2, { ...point, latitude: 51.45402 }),
        gym(3, { ...point, personListed: true, address: '' }),
      ],
      [],
    );
    expect(snapshot.gyms.map((row) => hasGymFlag(row.flags, GymSnapshotFlag.APPROXIMATE))).toEqual([true, false, true]);
  });

  it('sets run-by-gym and website flags and keeps 5 dp pins', () => {
    const [row] = encode([gym(1, { personListed: true, runByGym: true, hasWebsite: true })], []).gyms;
    expect(row.flags).toBe(GymSnapshotFlag.RUN_BY_GYM | GymSnapshotFlag.HAS_WEBSITE);
    expect([row.lat, row.lng]).toEqual([51.12346, -0.98765]);
    expect([row.locality, row.cc]).toEqual(['Sydney, Australia', 'AU']);
  });

  it('carries no uuid, owner, address line or count', () => {
    const [row] = encode([gym(1, { personListed: true })], [board(1, { ownerId: PERSON })]).gyms;
    expect(Object.keys(row).sort()).toEqual(['boards', 'cc', 'flags', 'lat', 'lng', 'locality', 'name', 'slug']);
    expect(JSON.stringify(row)).not.toContain('Climb Street');
    expect(JSON.stringify(row)).not.toContain(PERSON);
  });
});

describe('encodeGymMapSnapshot logos', () => {
  const LOGO = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.png';
  const LEGACY_LOGO = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.webp?v=1734567890';

  it.each<[string, string | null, string | undefined]>([
    ['keeps a logo this backend serves', LOGO, LOGO],
    ['keeps the older ?v= upload path', LEGACY_LOGO, LEGACY_LOGO],
    ['drops an external https logo', 'https://cdn.example.com/logo.png', undefined],
    ['drops our own backend written as an absolute URL', `https://ws.boardsesh.com${LOGO}`, undefined],
    ['drops a gym photo path', '/static/gym-photos/abc.jpg', undefined],
    ['drops a path that climbs out of the logo folder', '/static/gym-logos/../gym-photos/abc.jpg', undefined],
    ['drops an empty string', '', undefined],
    ['drops null', null, undefined],
  ])('%s', (_label, logoUrl, expected) => {
    const [row] = encode([gym(1, { logoUrl })], [board(1)]).gyms;
    expect(row.lg).toBe(expected);
    // No logo, no key: a gym without one costs no bytes.
    expect('lg' in row).toBe(expected !== undefined);
  });

  it('round-trips lg through the shared decoder', () => {
    const snapshot = encode([gym(1, { logoUrl: LOGO }), gym(2, { logoUrl: 'https://cdn.example.com/logo.png' })], []);
    const result = decodeGymSnapshot(JSON.stringify(snapshot));
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.snapshot.bySlug.get('gym-1')?.logoPath).toBe(LOGO);
    expect(result.snapshot.bySlug.get('gym-2')?.logoPath).toBeNull();
  });
});
