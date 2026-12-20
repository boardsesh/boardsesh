import { describe, expect, it } from 'vitest';
import {
  fitKey,
  isUnseen,
  newBenchmarksSeenKey,
  rankNewBenchmarks,
  type BenchmarkFitBoard,
  type NewBenchmarkCandidate,
  type RankNewBenchmarksOptions,
} from '../index';

const day = (dayOfMonth: number) => new Date(Date.UTC(2026, 10, dayOfMonth, 12)).toISOString();

function candidate(overrides: Partial<NewBenchmarkCandidate> & { climbUuid: string }): NewBenchmarkCandidate {
  return { angle: 40, markedAt: day(20), difficultyId: null, ascents: 0, ...overrides };
}

// A V5 climber: band V2..V6 is ids 16..23 here, the top V4..V6 is 20..23.
const AT_LEVEL: RankNewBenchmarksOptions = {
  gradeBand: { minDifficultyId: 16, maxDifficultyId: 23 },
  maxGradeBand: { minDifficultyId: 20, maxDifficultyId: 23 },
  boardAngle: 40,
  isAngleAdjustable: true,
};

const uuids = (ranked: ReadonlyArray<{ climbUuid: string }>) => ranked.map((row) => row.climbUuid);

describe('rankNewBenchmarks', () => {
  it('puts top-of-band climbs first, then the rest of the band, then the nearest outside it', () => {
    const ranked = rankNewBenchmarks(
      [
        candidate({ climbUuid: 'far-above', difficultyId: 30, markedAt: day(28) }),
        candidate({ climbUuid: 'low-band', difficultyId: 17, markedAt: day(27) }),
        candidate({ climbUuid: 'near-below', difficultyId: 14, markedAt: day(26) }),
        candidate({ climbUuid: 'top-band', difficultyId: 21, markedAt: day(10) }),
        candidate({ climbUuid: 'ungraded', difficultyId: null, markedAt: day(29) }),
      ],
      AT_LEVEL,
    );
    expect(uuids(ranked)).toEqual(['top-band', 'low-band', 'near-below', 'far-above', 'ungraded']);
    expect(ranked.map((row) => row.inGradeRange)).toEqual([true, true, false, false, false]);
  });

  it('orders newest first inside a grade tier, then by ascents', () => {
    const ranked = rankNewBenchmarks(
      [
        candidate({ climbUuid: 'older', difficultyId: 21, markedAt: day(10), ascents: 500 }),
        candidate({ climbUuid: 'newer-few', difficultyId: 22, markedAt: day(20), ascents: 3 }),
        candidate({ climbUuid: 'newer-many', difficultyId: 20, markedAt: day(20), ascents: 90 }),
      ],
      AT_LEVEL,
    );
    expect(uuids(ranked)).toEqual(['newer-many', 'newer-few', 'older']);
  });

  it("ranks the board's own angle first inside a tier on an adjustable board", () => {
    const ranked = rankNewBenchmarks(
      [
        candidate({ climbUuid: 'steep', angle: 50, difficultyId: 21, markedAt: day(28) }),
        candidate({ climbUuid: 'own', angle: 40, difficultyId: 21, markedAt: day(5) }),
        candidate({ climbUuid: 'own-out-of-band', angle: 40, difficultyId: 5, markedAt: day(29) }),
      ],
      AT_LEVEL,
    );
    expect(uuids(ranked)).toEqual(['own', 'steep', 'own-out-of-band']);
  });

  it('keeps only its own angle on a fixed-angle board', () => {
    const ranked = rankNewBenchmarks(
      [
        candidate({ climbUuid: 'at-25', angle: 25, markedAt: day(28) }),
        candidate({ climbUuid: 'at-40', angle: 40, markedAt: day(2) }),
      ],
      { ...AT_LEVEL, boardAngle: 40, isAngleAdjustable: false },
    );
    expect(uuids(ranked)).toEqual(['at-40']);
  });

  it('with no grade band orders newest first, then by ascents, and marks nothing in range', () => {
    const ranked = rankNewBenchmarks(
      [
        candidate({ climbUuid: 'old-popular', difficultyId: 21, markedAt: day(3), ascents: 900 }),
        candidate({ climbUuid: 'new-quiet', difficultyId: 40, markedAt: day(25), ascents: 1 }),
        candidate({ climbUuid: 'new-busy', difficultyId: 2, markedAt: day(25), ascents: 40 }),
      ],
      { gradeBand: null, maxGradeBand: null, boardAngle: 40, isAngleAdjustable: true },
    );
    expect(uuids(ranked)).toEqual(['new-busy', 'new-quiet', 'old-popular']);
    expect(ranked.every((row) => !row.inGradeRange)).toBe(true);
  });

  it('keeps the caller fields and does not mutate the input', () => {
    const input = [
      { ...candidate({ climbUuid: 'b', markedAt: day(1) }), boardType: 'kilter' },
      { ...candidate({ climbUuid: 'a', markedAt: day(2) }), boardType: 'kilter' },
    ];
    const ranked = rankNewBenchmarks(input, { ...AT_LEVEL, gradeBand: null, maxGradeBand: null });
    expect(ranked[0]).toMatchObject({ climbUuid: 'a', boardType: 'kilter' });
    expect(uuids(input)).toEqual(['b', 'a']);
  });
});

describe('fitKey', () => {
  const board: BenchmarkFitBoard = {
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: [20, 1],
    angle: 40,
    isAngleAdjustable: true,
  };

  it('collapses boards that differ only in set order or adjustable angle', () => {
    expect(fitKey(board)).toBe(fitKey({ ...board, setIds: [1, 20], angle: 50 }));
  });

  it('separates size, sets, layout and fixed angles', () => {
    const key = fitKey(board);
    expect(fitKey({ ...board, sizeId: 7 })).not.toBe(key);
    expect(fitKey({ ...board, setIds: [1] })).not.toBe(key);
    expect(fitKey({ ...board, layoutId: 8 })).not.toBe(key);
    expect(fitKey({ ...board, isAngleAdjustable: false })).not.toBe(key);
    expect(fitKey({ ...board, isAngleAdjustable: false, angle: 25 })).not.toBe(
      fitKey({ ...board, isAngleAdjustable: false, angle: 40 }),
    );
  });

  it('reads the same for a board with no sets', () => {
    expect(fitKey({ ...board, setIds: [] })).toBe('kilter:1:10:all:adjustable');
  });
});

describe('isUnseen', () => {
  it('is unseen until the list is opened, then hidden until something newer lands', () => {
    expect(isUnseen(day(20), null)).toBe(true);
    expect(isUnseen(day(20), day(20))).toBe(false);
    expect(isUnseen(day(20), day(21))).toBe(false);
    expect(isUnseen(day(22), day(21))).toBe(true);
  });

  it('never shows a shelf without marks, and ignores an unreadable seen mark', () => {
    expect(isUnseen(null, null)).toBe(false);
    expect(isUnseen(day(20), 'garbage')).toBe(true);
  });

  it('keys the seen mark by viewer and fit', () => {
    expect(newBenchmarksSeenKey('user-1', 'kilter:1:10:all:adjustable')).toBe(
      'newBenchmarksSeen:user-1:kilter:1:10:all:adjustable',
    );
  });
});
