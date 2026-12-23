import { describe, expect, it } from 'vitest';
import {
  AngleState,
  GymSnapshotFlag,
  SETUP_SOURCE_BY_CODE,
  decodeSnapshotBoard,
  hasGymFlag,
  isAngleStateCode,
  isBoardSetupSourceCode,
  isConfirmedSetup,
  isGymSnapshotV1,
  readAngleState,
  readSetupSource,
  type GymSnapshotV1,
} from '../snapshot-types';

const SNAPSHOT: GymSnapshotV1 = {
  v: 1,
  generatedAt: '2026-12-21T09:00:00.000Z',
  boardTypes: ['kilter', 'tension'],
  gyms: [
    {
      slug: 'eustonwall',
      name: 'EustonWall Climbing Centre',
      lat: 51.52653,
      lng: -0.13868,
      cc: 'GB',
      locality: 'Regents Place, London',
      flags: GymSnapshotFlag.RUN_BY_GYM | GymSnapshotFlag.HAS_WEBSITE,
      boards: [
        [0, 1, 10, 'k', AngleState.UNKNOWN, 0],
        [1, 10, 6, 'a', AngleState.FIXED, 45],
      ],
    },
  ],
};

describe('gym snapshot v1 types', () => {
  it('survives a JSON round trip and passes the envelope check', () => {
    expect(isGymSnapshotV1(JSON.parse(JSON.stringify(SNAPSHOT)))).toBe(true);
    expect(isGymSnapshotV1({ ...SNAPSHOT, v: 2 })).toBe(false);
    expect(isGymSnapshotV1({ v: 1, gyms: [] })).toBe(false);
    expect(isGymSnapshotV1(null)).toBe(false);
  });

  it('keeps the flag bits distinct and readable', () => {
    const bits = Object.values(GymSnapshotFlag);
    expect(new Set(bits).size).toBe(bits.length);
    const flags = SNAPSHOT.gyms[0].flags;
    expect(hasGymFlag(flags, GymSnapshotFlag.RUN_BY_GYM)).toBe(true);
    expect(hasGymFlag(flags, GymSnapshotFlag.HAS_WEBSITE)).toBe(true);
    expect(hasGymFlag(flags, GymSnapshotFlag.HOME_WALL)).toBe(false);
    expect(hasGymFlag(flags, GymSnapshotFlag.APPROXIMATE)).toBe(false);
  });

  it('maps every source code to the GraphQL enum and says which are confirmed', () => {
    expect(SETUP_SOURCE_BY_CODE).toEqual({
      k: 'KILTER_IMPORT',
      a: 'AURORA_CRAWL',
      o: 'OWNER',
      d: 'DEFAULT',
      m: 'MOONBOARD_SYNC',
    });
    expect((['k', 'a', 'o', 'd', 'm'] as const).filter(isConfirmedSetup)).toEqual(['k', 'a', 'o']);
  });

  it('guards wire codes', () => {
    expect(isBoardSetupSourceCode('a')).toBe(true);
    expect(isBoardSetupSourceCode('x')).toBe(false);
    expect(isBoardSetupSourceCode(1)).toBe(false);
    expect([0, 1, 2].every(isAngleStateCode)).toBe(true);
    expect(isAngleStateCode(3)).toBe(false);
    expect(isAngleStateCode('1')).toBe(false);
  });
});

describe('v1 tolerance rules', () => {
  // What a later v1 encoder might send: a new top-level key, a new row key, a
  // new flag bit, a 7th tuple entry, a new src letter, a new angle state and a
  // board type this reader has never heard of.
  const FUTURE_FILE: unknown = JSON.parse(
    JSON.stringify({
      v: 1,
      generatedAt: '2027-06-01T09:00:00.000Z',
      boardTypes: ['kilter', 'tension', 'hangboard9000'],
      regions: ['GB'],
      gyms: [
        {
          slug: 'eustonwall',
          name: 'EustonWall Climbing Centre',
          lat: 51.52653,
          lng: -0.13868,
          cc: 'GB',
          locality: 'Regents Place, London',
          flags: GymSnapshotFlag.RUN_BY_GYM | 16 | 64,
          openingSoon: true,
          boards: [
            [0, 1, 10, 'k', 0, 0, 'extra'],
            [1, 10, 6, 'z', 2, 45],
            [1, 10, 6, 'a', 9, 45],
            [2, 1, 1, 'o', 0, 0],
            [7, 1, 1, 'k', 0, 0],
            [0, 1],
          ],
        },
      ],
    }),
  );
  const knownTypes = new Set(['kilter', 'tension']);
  const isKnown = (boardType: string) => knownTypes.has(boardType);

  it('accepts the envelope and reads the known flag bits', () => {
    expect(isGymSnapshotV1(FUTURE_FILE)).toBe(true);
    if (!isGymSnapshotV1(FUTURE_FILE)) {
      return;
    }
    const [gym] = FUTURE_FILE.gyms;
    expect(hasGymFlag(gym.flags, GymSnapshotFlag.RUN_BY_GYM)).toBe(true);
    expect(hasGymFlag(gym.flags, GymSnapshotFlag.HOME_WALL)).toBe(false);
    expect(hasGymFlag(gym.flags, GymSnapshotFlag.HAS_WEBSITE)).toBe(false);
  });

  it('decodes each board by the rules and skips only the boards it cannot read', () => {
    if (!isGymSnapshotV1(FUTURE_FILE)) {
      throw new Error('envelope rejected');
    }
    const { boardTypes, gyms } = FUTURE_FILE;
    const decoded = gyms[0].boards.map((entry) => decodeSnapshotBoard(entry, boardTypes, isKnown));
    expect(decoded).toEqual([
      // 7th entry ignored.
      { boardType: 'kilter', layoutId: 1, sizeId: 10, src: 'k', angleState: AngleState.UNKNOWN, angle: undefined },
      // Unknown src reads as d: no layout, size or angle.
      { boardType: 'tension', layoutId: 0, sizeId: 0, src: 'd', angleState: AngleState.UNKNOWN, angle: undefined },
      // Unknown angle state reads as UNKNOWN: no angle.
      { boardType: 'tension', layoutId: 10, sizeId: 6, src: 'a', angleState: AngleState.UNKNOWN, angle: undefined },
      // A board type this reader does not know, an index past the list, a short tuple.
      null,
      null,
      null,
    ]);
  });

  it('never carries an angle or setup the source cannot know', () => {
    expect(decodeSnapshotBoard([0, 3, 4, 'd', 2, 40], ['kilter'], isKnown)).toMatchObject({
      layoutId: 0,
      sizeId: 0,
      angleState: AngleState.UNKNOWN,
      angle: undefined,
    });
    expect(decodeSnapshotBoard([0, 3, 4, 'o', 2, 40], ['kilter'], isKnown)).toMatchObject({
      layoutId: 3,
      angleState: AngleState.UNKNOWN,
      angle: undefined,
    });
    expect(decodeSnapshotBoard([0, 3, 4, 'a', 1, 40], ['kilter'], isKnown)).toMatchObject({
      angleState: AngleState.ADJUSTABLE,
      angle: undefined,
    });
    expect(decodeSnapshotBoard('kilter', ['kilter'], isKnown)).toBeNull();
  });

  it('rounds a fixed angle to whole degrees and drops one that cannot be real', () => {
    const fixedAngle = (angle: unknown) => decodeSnapshotBoard([0, 1, 10, 'a', 2, angle], ['kilter'], isKnown);
    expect(fixedAngle(45)).toMatchObject({ angleState: AngleState.FIXED, angle: 45 });
    expect(fixedAngle(42.5)).toMatchObject({ angleState: AngleState.FIXED, angle: 43 });
    expect(fixedAngle(39.4)).toMatchObject({ angle: 39 });
    expect(fixedAngle(90)).toMatchObject({ angle: 90 });
    // Still FIXED, but no number to show: the UI says "fixed", never "0°".
    for (const unusable of [0, 0.4, -10, 91, 90.6, Number.NaN, Number.POSITIVE_INFINITY, '45', null]) {
      expect(fixedAngle(unusable)).toMatchObject({ angleState: AngleState.FIXED, angle: undefined });
    }
  });

  it('reads unknown codes as the safe default', () => {
    expect(readSetupSource('q')).toBe('d');
    expect(readSetupSource('m')).toBe('m');
    expect(readAngleState(5)).toBe(AngleState.UNKNOWN);
    expect(readAngleState(AngleState.FIXED)).toBe(AngleState.FIXED);
  });
});
