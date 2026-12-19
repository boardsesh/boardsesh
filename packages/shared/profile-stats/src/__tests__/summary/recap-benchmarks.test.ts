import { describe, expect, it } from 'vitest';
import {
  buildRecapBenchmarks,
  type RecapBenchmarkExampleFacts,
  type RecapBenchmarksFacts,
  type RecapBenchmarkSetupFacts,
} from '../../summary/recap-benchmarks';

// Difficulty ids on the shared scale: 10 4a, 11 4b, 12 4c (all V0), 13 5a, 14 5b (both V1), 15 5c
// (V2), 16 6a (V3), 17 6a+ (V3+), 18 6b (V4), 19 6b+ (V4+), 20 6c (V5), 21 6c+ (V5+), 22 7a (V6),
// 23 7a+ (V7).
const NOVEMBER = { kind: 'month', month: '2026-11' } as const;

function setupOf(
  boardType: string,
  angle: number,
  counts: { done?: number; total?: number; firstSends?: number; completed?: number[] } = {},
): RecapBenchmarkSetupFacts {
  return {
    boardType,
    layoutId: boardType === 'kilter' ? 1 : 10,
    angle,
    benchmarkTerm: boardType === 'kilter' ? 'verified' : 'benchmark',
    done: counts.done ?? 10,
    total: counts.total ?? 100,
    firstSendsInPeriod: counts.firstSends ?? 0,
    completedGradesInPeriod: counts.completed ?? [],
  };
}

function exampleOf(setup: RecapBenchmarkSetupFacts, difficulty: number, art = true): RecapBenchmarkExampleFacts {
  return {
    boardType: setup.boardType,
    layoutId: setup.layoutId,
    angle: setup.angle,
    climbUuid: `climb-${difficulty}`,
    climbName: `Climb ${difficulty}`,
    difficulty,
    date: '2026-11-12',
    frames: art ? 'p1r12' : null,
    renderBoard: art ? { layoutId: setup.layoutId, sizeId: 7, setIds: [1, 2] } : null,
  };
}

function factsOf(
  setups: RecapBenchmarkSetupFacts[],
  options: {
    grades?: RecapBenchmarksFacts['grades'];
    examples?: RecapBenchmarkExampleFacts[];
    period?: { month?: string | null; year?: number | null };
  } = {},
): RecapBenchmarksFacts {
  return {
    setup: setups[0] ?? null,
    setups,
    grades: options.grades ?? [],
    period: {
      month: '2026-11',
      year: null,
      ...options.period,
      firstSends: setups.reduce((sum, setup) => sum + setup.firstSendsInPeriod, 0),
      examples: options.examples ?? [],
    },
  };
}

const vGrade = (facts: RecapBenchmarksFacts | null) => ({ facts, gradeFormat: 'v-grade' as const });

describe('buildRecapBenchmarks', () => {
  it('has no page without an answer, for another period, or with nothing first sent in it', () => {
    const tension = setupOf('tension', 40, { firstSends: 2 });
    expect(buildRecapBenchmarks(null, NOVEMBER)).toBeNull();
    expect(buildRecapBenchmarks(vGrade(null), NOVEMBER)).toBeNull();
    expect(buildRecapBenchmarks(vGrade({ ...factsOf([tension]), period: null }), NOVEMBER)).toBeNull();
    expect(buildRecapBenchmarks(vGrade(factsOf([tension], { period: { month: '2026-10' } })), NOVEMBER)).toBeNull();
    expect(buildRecapBenchmarks(vGrade(factsOf([setupOf('kilter', 40)])), NOVEMBER)).toBeNull();
  });

  it('shows two Tension benchmarks in a Kilter-heavy month, each named on its own board', () => {
    const kilter = setupOf('kilter', 40, { done: 124, total: 267 });
    const tension = setupOf('tension', 40, { done: 12, total: 100, firstSends: 2 });
    const page = buildRecapBenchmarks(
      vGrade(factsOf([kilter, tension], { examples: [exampleOf(tension, 20), exampleOf(tension, 19, false)] })),
      NOVEMBER,
    );
    expect(page).toMatchObject({
      period: NOVEMBER,
      firstSends: 2,
      boardTypes: ['tension'],
      gradeLines: [],
      moreGrades: 0,
      lead: {
        setup: { boardType: 'tension', layoutId: 10, angle: 40 },
        benchmarkTerm: 'benchmark',
        done: 12,
        total: 100,
      },
    });
    expect(page?.examples).toEqual([
      expect.objectContaining({
        boardType: 'tension',
        label: 'V5',
        art: { frames: 'p1r12', layoutId: 10, sizeId: 7, setIds: [1, 2] },
      }),
      // 6b+ reads V4+, as on every other screen. No art joined, so the words play alone.
      expect.objectContaining({ boardType: 'tension', label: 'V4+', art: null }),
    ]);
  });

  it('dates a merged grade on the answered setup by its last part, and only once every part is done', () => {
    const kilter = setupOf('kilter', 40, { firstSends: 3 });
    // 4a finished in November but 4b still open: V0 is not finished.
    // 5a finished in October and 5b in November: V1 was finished in November.
    // 6b+ finished in November with 6b still open: V4+ is a grade of its own, so it is finished.
    const grades = [
      { difficulty: 10, done: 6, total: 6, completedOn: '2026-11-09' },
      { difficulty: 11, done: 2, total: 5, completedOn: null },
      { difficulty: 13, done: 8, total: 8, completedOn: '2026-10-20' },
      { difficulty: 14, done: 9, total: 9, completedOn: '2026-11-03' },
      { difficulty: 18, done: 8, total: 18, completedOn: null },
      { difficulty: 19, done: 13, total: 13, completedOn: '2026-11-12' },
    ];
    const facts = factsOf([kilter], { grades });
    expect(buildRecapBenchmarks(vGrade(facts), NOVEMBER)?.gradeLines).toEqual([
      {
        setup: { boardType: 'kilter', layoutId: 1, angle: 40 },
        benchmarkTerm: 'verified',
        difficulty: 19,
        label: 'V4+',
      },
      {
        setup: { boardType: 'kilter', layoutId: 1, angle: 40 },
        benchmarkTerm: 'verified',
        difficulty: 13,
        label: 'V1',
      },
    ]);
    // In Font every grade stands alone: 6B+, 5B and 4A were finished in November, hardest first.
    const font = buildRecapBenchmarks({ facts, gradeFormat: 'font' }, NOVEMBER);
    expect(font?.gradeLines.map((line) => line.label)).toEqual(['6B+', '5B', '4A']);
  });

  it('names a merged grade on another setup only when every part of it was finished in the period', () => {
    const kilter = setupOf('kilter', 40, { firstSends: 1 });
    // Not the answered setup: only its finished ids are known, not which ids its list has.
    const tension = setupOf('tension', 40, { firstSends: 6, completed: [10, 13, 14, 18, 22] });
    const facts = factsOf([kilter, tension]);
    // 4a alone may be all of V0 on this list, or a third: left out. 5a and 5b make all of V1.
    // 6b is all of V4 (6b+ is V4+), and 7a is all of V6. Three lines named, none left over.
    expect(buildRecapBenchmarks(vGrade(facts), NOVEMBER)?.gradeLines.map((line) => line.label)).toEqual([
      'V6',
      'V4',
      'V1',
    ]);
    expect(
      buildRecapBenchmarks({ facts, gradeFormat: 'both' }, NOVEMBER)?.gradeLines.map((line) => line.label),
    ).toEqual(['V6 / 7A', 'V4 / 6B', 'V1 / 5A–5B']);
    // In Font every finished id is a grade of its own: five lines, three named.
    const font = buildRecapBenchmarks({ facts, gradeFormat: 'font' }, NOVEMBER);
    expect(font?.gradeLines.map((line) => line.label)).toEqual(['7A', '6B', '5B']);
    expect(font?.moreGrades).toBe(2);
  });

  it.each([
    ['v-grade', ['V2', 'V1']],
    ['both', ['V2 / 6A', 'V1 / 5A']],
    ['font', ['6A', '5A']],
  ] as const)('counts only MoonBoard catalogue grades on another setup in %s', (gradeFormat, labels) => {
    // MoonBoard offers 5+ (id 13) and 6A (id 16), never 5B/5C (ids 14/15).
    // The label lookup keeps 14/15 for rounded averages, not benchmark denominators.
    const moon = setupOf('moonboard', 40, { firstSends: 2, completed: [13, 16] });
    const grades = [13, 16].map((difficulty) => ({
      difficulty,
      done: 1,
      total: 1,
      completedOn: '2026-11-12',
    }));
    for (const period of [NOVEMBER, { kind: 'year', year: 2026 }] as const) {
      const periodFields = period.kind === 'year' ? { month: null, year: 2026 } : {};
      const answered = factsOf([moon], { grades, period: periodFields });
      const other = factsOf([setupOf('kilter', 40), moon], { period: periodFields });
      const answeredLines = buildRecapBenchmarks({ facts: answered, gradeFormat }, period)?.gradeLines;
      const otherLines = buildRecapBenchmarks({ facts: other, gradeFormat }, period)?.gradeLines;
      expect(otherLines?.map((line) => line.label)).toEqual(labels);
      expect(otherLines).toEqual(answeredLines);
    }
  });

  it('follows the board: MoonBoard 6A+ is the only V3, so it alone finishes V3', () => {
    const moon = setupOf('moonboard', 40, { firstSends: 1, completed: [17] });
    const facts = factsOf([setupOf('kilter', 40), moon]);
    expect(buildRecapBenchmarks(vGrade(facts), NOVEMBER)?.gradeLines.map((line) => line.label)).toEqual(['V3']);
  });

  it('puts the setup with the most first sends first, names three grades and counts the rest', () => {
    const kilter = setupOf('kilter', 40, { firstSends: 1 });
    const kilter45 = setupOf('kilter', 45, { firstSends: 4, completed: [15, 22] });
    const tension = setupOf('tension', 40, { firstSends: 4, completed: [13, 14, 23] });
    const page = buildRecapBenchmarks(vGrade(factsOf([kilter, tension, kilter45])), NOVEMBER);
    // Tension and Kilter 45° tie on four; the server's order (Tension first) breaks it.
    expect(page?.gradeLines.map((line) => `${line.setup.boardType} ${line.setup.angle} ${line.label}`)).toEqual([
      'tension 40 V7',
      'tension 40 V1',
      'kilter 45 V6',
    ]);
    expect(page?.moreGrades).toBe(1);
    expect(page?.boardTypes).toEqual(['tension', 'kilter']);
    expect(page?.lead?.setup).toEqual({ boardType: 'tension', layoutId: 10, angle: 40 });
  });

  it('reads a Kilter-only month as Kilter boards alone, the term rule input', () => {
    const kilter = setupOf('kilter', 40, { firstSends: 3 });
    const kilter45 = setupOf('kilter', 45, { firstSends: 1 });
    expect(buildRecapBenchmarks(vGrade(factsOf([kilter, kilter45])), NOVEMBER)?.boardTypes).toEqual(['kilter']);
  });

  it('reads a year answer for a year story', () => {
    const tension = setupOf('tension', 40, { firstSends: 9 });
    const facts = factsOf([tension], { period: { month: null, year: 2026 } });
    expect(buildRecapBenchmarks(vGrade(facts), { kind: 'year', year: 2026 })?.firstSends).toBe(9);
    expect(buildRecapBenchmarks(vGrade(facts), { kind: 'year', year: 2025 })).toBeNull();
    expect(buildRecapBenchmarks(vGrade(facts), NOVEMBER)).toBeNull();
  });
});
