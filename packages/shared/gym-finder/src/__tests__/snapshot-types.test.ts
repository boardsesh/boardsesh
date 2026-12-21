import { describe, expect, it } from 'vitest';
import {
  AngleState,
  GymSnapshotFlag,
  SETUP_SOURCE_BY_CODE,
  hasGymFlag,
  isAngleStateCode,
  isBoardSetupSourceCode,
  isConfirmedSetup,
  isGymSnapshotV1,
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
