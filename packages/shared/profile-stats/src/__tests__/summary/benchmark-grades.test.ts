import { describe, expect, it } from 'vitest';
import {
  benchmarkFitsBoard,
  benchmarkWallsByLayout,
  type BenchmarkListEntry,
  type BenchmarkSendFact,
} from '../../summary/benchmark-catalogue';
import {
  benchmarkFocusIndex,
  benchmarkGradeWindow,
  closestBenchmarkGrade,
  mergeBenchmarkGradeRows,
  type BenchmarkGradeRow,
} from '../../summary/benchmark-grades';

const row = (
  difficulty: number,
  done: number,
  total: number,
  completedOn: string | null = null,
): BenchmarkGradeRow => ({
  difficulty,
  done,
  total,
  completedOn,
});

describe('closestBenchmarkGrade', () => {
  it('picks the highest share done among started grades', () => {
    expect(closestBenchmarkGrade([row(16, 31, 31, '2026-01-01'), row(18, 23, 31), row(20, 2, 3)])).toEqual(
      row(18, 23, 31),
    );
  });

  it('never picks a grade not started, nor a complete one', () => {
    expect(closestBenchmarkGrade([row(16, 5, 5, '2026-01-01'), row(28, 0, 1)])).toBeNull();
  });

  it('breaks an equal share by fewer left, then by the easier grade', () => {
    expect(closestBenchmarkGrade([row(20, 4, 6), row(18, 2, 3)])).toEqual(row(18, 2, 3));
    expect(closestBenchmarkGrade([row(22, 1, 2), row(20, 1, 2)])).toEqual(row(20, 1, 2));
  });
});

describe('mergeBenchmarkGradeRows', () => {
  const vGrade = (difficulty: number) => (difficulty === 18 || difficulty === 19 ? 'V4' : `id${difficulty}`);

  it('sums rows that read alike, easiest first, keeping the lowest id and the highest', () => {
    expect(mergeBenchmarkGradeRows([row(20, 1, 9), row(19, 10, 12), row(18, 13, 19)], vGrade)).toEqual([
      { label: 'V4', difficulty: 18, maxDifficulty: 19, done: 23, total: 31, completedOn: null },
      { label: 'id20', difficulty: 20, maxDifficulty: 20, done: 1, total: 9, completedOn: null },
    ]);
  });

  it('is complete only when every merged row is, on the latest date', () => {
    const merged = mergeBenchmarkGradeRows([row(18, 3, 3, '2026-02-01'), row(19, 2, 2, '2026-03-04')], vGrade);
    expect(merged).toEqual([
      { label: 'V4', difficulty: 18, maxDifficulty: 19, done: 5, total: 5, completedOn: '2026-03-04' },
    ]);
    const partial = mergeBenchmarkGradeRows([row(18, 3, 3, '2026-02-01'), row(19, 1, 2)], vGrade);
    expect(partial[0].completedOn).toBeNull();
  });
});

describe('benchmarkFitsBoard', () => {
  const climb: BenchmarkListEntry = {
    climbUuid: 'x',
    layoutId: 1,
    angle: 40,
    difficulty: 18,
    compatibleSizeIds: [10],
    requiredSetIds: [1, 2],
  };

  it('fits every wall when no wall is known', () => {
    expect(benchmarkFitsBoard('kilter', climb, null)).toBe(true);
  });

  it('needs the size on a sized board, and every required set', () => {
    expect(benchmarkFitsBoard('kilter', climb, { sizeId: 10, setIds: [1, 2, 3] })).toBe(true);
    expect(benchmarkFitsBoard('kilter', climb, { sizeId: 14, setIds: [1, 2] })).toBe(false);
    expect(benchmarkFitsBoard('kilter', climb, { sizeId: 10, setIds: [1] })).toBe(false);
  });

  it('never tests the size on MoonBoard, whose climbs carry none', () => {
    const moon = { ...climb, compatibleSizeIds: null };
    expect(benchmarkFitsBoard('moonboard', moon, { sizeId: 1, setIds: [1, 2] })).toBe(true);
  });

  it('fits a climb whose sets are unknown', () => {
    expect(benchmarkFitsBoard('kilter', { ...climb, requiredSetIds: null }, { sizeId: 10, setIds: [] })).toBe(true);
  });
});

describe('benchmarkWallsByLayout', () => {
  const list: BenchmarkListEntry[] = ['a', 'b', 'c'].map((climbUuid) => ({
    climbUuid,
    layoutId: 1,
    angle: 40,
    difficulty: 18,
    compatibleSizeIds: null,
    requiredSetIds: null,
  }));
  const send = (climbUuid: string, boardId: number | null, climbedAt: string): BenchmarkSendFact => ({
    uuid: `${climbUuid}-${boardId}`,
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    status: 'send',
    climbedAt,
    dayPrecision: false,
    reportingDate: null,
    boardId,
  });

  it('picks the wall with the most benchmark sends on each layout, the newest breaking a tie', () => {
    const lists = new Map([['kilter', list]]);
    expect(
      benchmarkWallsByLayout(
        [
          send('a', 7, '2026-01-01T00:00:00Z'),
          send('b', 7, '2026-01-02T00:00:00Z'),
          send('c', 9, '2026-05-01T00:00:00Z'),
        ],
        lists,
      ),
    ).toEqual(new Map([['kilter\u00001', 7]]));
    expect(
      benchmarkWallsByLayout([send('a', 7, '2026-01-01T00:00:00Z'), send('b', 9, '2026-05-01T00:00:00Z')], lists),
    ).toEqual(new Map([['kilter\u00001', 9]]));
  });

  it('says nothing for sends with no wall or off the list', () => {
    const lists = new Map([['kilter', list]]);
    expect(
      benchmarkWallsByLayout([send('a', null, '2026-01-01T00:00:00Z'), send('zz', 7, '2026-01-01T00:00:00Z')], lists),
    ).toEqual(new Map());
  });
});

describe('benchmarkFocusIndex and benchmarkGradeWindow', () => {
  const ladder = [
    row(10, 4, 4, '2026-01-01'),
    row(12, 6, 6, '2026-02-01'),
    row(14, 3, 9),
    row(16, 0, 12),
    row(18, 0, 8),
  ];
  const grades = (rows: BenchmarkGradeRow[]) => rows.map((entry) => entry.difficulty);

  it('centres on the closest grade', () => {
    expect(benchmarkFocusIndex(ladder, ladder[2])).toBe(2);
  });

  it('without a closest grade, heads for the next grade to do above the hardest send', () => {
    const allDone = [row(10, 4, 4, '2026-01-01'), row(12, 1, 1, '2026-02-01'), row(14, 0, 9), row(16, 0, 12)];
    expect(benchmarkFocusIndex(allDone, closestBenchmarkGrade(allDone))).toBe(2);
    const everyGrade = [row(10, 4, 4, '2026-01-01'), row(12, 1, 1, '2026-02-01')];
    expect(benchmarkFocusIndex(everyGrade, null)).toBe(1);
    expect(benchmarkFocusIndex([], null)).toBe(-1);
  });

  it('keeps the focus in the middle of a short list, clamped at the ends', () => {
    const long = [...ladder, row(20, 0, 3), row(22, 0, 2)];
    expect(grades(benchmarkGradeWindow(long, 3, 5))).toEqual([12, 14, 16, 18, 20]);
    expect(grades(benchmarkGradeWindow(long, 0, 5))).toEqual([10, 12, 14, 16, 18]);
    expect(grades(benchmarkGradeWindow(long, 6, 5))).toEqual([14, 16, 18, 20, 22]);
    expect(grades(benchmarkGradeWindow(ladder.slice(0, 3), 1, 5))).toEqual([10, 12, 14]);
  });
});
