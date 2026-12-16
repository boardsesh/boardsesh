import type { UserBoard } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { benchmarkGradeSearchIntent, boardForBenchmarkSetup } from '../benchmark-grade-search';

function boardOf(overrides: Partial<UserBoard>): UserBoard {
  return {
    uuid: 'board',
    boardType: 'moonboard',
    layoutId: 2,
    sizeId: 1,
    setIds: '1,2',
    angle: 40,
    isAngleAdjustable: true,
    ...overrides,
  } as UserBoard;
}

const SETUP = { boardType: 'moonboard', layoutId: 2, angle: 25 };

describe('boardForBenchmarkSetup', () => {
  it('takes the active board when it is the setup, at the setup angle', () => {
    const active = boardOf({ uuid: 'active' });
    expect(boardForBenchmarkSetup([], active, SETUP, null)).toEqual({ ...active, angle: 25 });
  });

  it('returns the board itself when the angle already matches', () => {
    const active = boardOf({ uuid: 'active', angle: 25 });
    expect(boardForBenchmarkSetup([], active, SETUP, null)).toBe(active);
  });

  it('skips boards of another type or layout, and has none to give then', () => {
    const boards = [boardOf({ boardType: 'kilter' }), boardOf({ layoutId: 3 })];
    expect(boardForBenchmarkSetup(boards, null, SETUP, null)).toBeNull();
  });

  it('only uses a fixed-angle wall at its own angle', () => {
    const fixed40 = boardOf({ uuid: 'fixed40', isAngleAdjustable: false, angle: 40 });
    const fixed25 = boardOf({ uuid: 'fixed25', isAngleAdjustable: false, angle: 25 });
    expect(boardForBenchmarkSetup([fixed40], null, SETUP, null)).toBeNull();
    expect(boardForBenchmarkSetup([fixed40, fixed25], null, SETUP, null)?.uuid).toBe('fixed25');
  });

  it('keeps the active board when it fits, then prefers the fitted wall, hold sets in any order', () => {
    const active = boardOf({ uuid: 'active', sizeId: 1, setIds: '1' });
    const other = boardOf({ uuid: 'other', sizeId: 2, setIds: '1' });
    const fitted = boardOf({ uuid: 'fitted', sizeId: 1, setIds: '2,1' });
    const wall = { sizeId: 1, setIds: [1, 2] };
    expect(boardForBenchmarkSetup([fitted], active, SETUP, wall)?.uuid).toBe('active');
    expect(boardForBenchmarkSetup([other, fitted], null, SETUP, wall)?.uuid).toBe('fitted');
    expect(boardForBenchmarkSetup([other, fitted], boardOf({ boardType: 'kilter' }), SETUP, wall)?.uuid).toBe('fitted');
  });
});

describe('benchmarkGradeSearchIntent', () => {
  it('asks for the row grade range, benchmarks only, sends hidden, from the default search', () => {
    expect(benchmarkGradeSearchIntent(SETUP, { difficulty: 10, maxDifficulty: 12 })).toEqual({
      boardType: 'moonboard',
      layoutId: 2,
      filters: {
        sortBy: 'ascents',
        sortOrder: 'desc',
        status: 'any',
        boulders: true,
        routes: false,
        minGrade: 10,
        maxGrade: 12,
        hideCompleted: true,
      },
      boardFilters: { onlyBenchmarks: true },
    });
  });
});
