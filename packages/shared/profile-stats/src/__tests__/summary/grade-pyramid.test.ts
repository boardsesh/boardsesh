import { formatGradeByDifficultyId } from '@boardsesh/play-view';
import { describe, expect, it } from 'vitest';
import { buildGradePyramid } from '../../summary/grade-pyramid';
import { establishedClimber, fact, prepare, typicalClimber, utc } from './fixtures';

const at = (minute: number) => utc(2026, 12, 3, 7, minute);

describe('buildGradePyramid', () => {
  it('builds the typical climber: three grades, hardest first, flashes split out', () => {
    expect(buildGradePyramid(prepare(typicalClimber()))).toEqual([
      { difficulty: 20, boardType: 'kilter', sends: 1, flashes: 0 },
      { difficulty: 18, boardType: 'kilter', sends: 3, flashes: 1 },
      { difficulty: 16, boardType: 'kilter', sends: 2, flashes: 1 },
    ]);
  });

  it('builds the established climber: eight grades, distinct climbs per grade', () => {
    expect(buildGradePyramid(prepare(establishedClimber()))).toEqual([
      { difficulty: 26, boardType: 'kilter', sends: 19, flashes: 2 },
      { difficulty: 24, boardType: 'kilter', sends: 20, flashes: 2 },
      { difficulty: 22, boardType: 'kilter', sends: 20, flashes: 3 },
      { difficulty: 20, boardType: 'kilter', sends: 19, flashes: 3 },
      { difficulty: 18, boardType: 'kilter', sends: 19, flashes: 3 },
      { difficulty: 16, boardType: 'kilter', sends: 19, flashes: 3 },
      { difficulty: 14, boardType: 'kilter', sends: 19, flashes: 3 },
      { difficulty: 12, boardType: 'kilter', sends: 19, flashes: 3 },
    ]);
  });

  it.each([
    ['no ticks', []],
    ['attempts only', [fact({ status: 'attempt', climbedAt: at(0) }), fact({ status: 'attempt', climbedAt: at(1) })]],
    ['ungraded sends only', [fact({ difficulty: null, climbedAt: at(0) })]],
  ])('is empty for %s', (_label, facts) => {
    expect(buildGradePyramid(prepare(facts))).toEqual([]);
  });

  it('counts a climb repeated five times once', () => {
    const repeats = [0, 1, 2, 3, 4].map((minute) => fact({ climbedAt: at(minute) }));
    expect(buildGradePyramid(prepare(repeats))).toEqual([
      { difficulty: 20, boardType: 'kilter', sends: 1, flashes: 0 },
    ]);
  });

  it('counts a climb sent at two angles once per grade, as userProfileStats does', () => {
    const facts = [
      fact({ angle: 40, difficulty: 20, status: 'flash', climbedAt: at(0) }),
      fact({ angle: 45, difficulty: 22, climbedAt: at(1) }),
      fact({ angle: 50, difficulty: 22, climbedAt: at(2) }),
    ];
    expect(buildGradePyramid(prepare(facts))).toEqual([
      { difficulty: 22, boardType: 'kilter', sends: 1, flashes: 0 },
      { difficulty: 20, boardType: 'kilter', sends: 1, flashes: 1 },
    ]);
  });

  it('keeps the same climb uuid on two boards apart, one row per board', () => {
    const facts = [fact({ climbedAt: at(0) }), fact({ boardType: 'tension', climbedAt: at(1) })];
    expect(buildGradePyramid(prepare(facts))).toEqual([
      { difficulty: 20, boardType: 'kilter', sends: 1, flashes: 0 },
      { difficulty: 20, boardType: 'tension', sends: 1, flashes: 0 },
    ]);
  });

  describe('every board chosen', () => {
    // Id 16 reads 6a/V3 on Kilter and Tension but 6A/V2 on MoonBoard; id 17 reads
    // V3+ on the shared scale and V3 on MoonBoard; id 15 is V2 everywhere.
    const facts = [
      fact({ boardType: 'moonboard', climbUuid: 'm16', difficulty: 16, status: 'flash', climbedAt: at(0) }),
      fact({ boardType: 'tension', climbUuid: 't16', difficulty: 16, climbedAt: at(1) }),
      fact({ climbUuid: 'k16', difficulty: 16, climbedAt: at(2) }),
      fact({ climbUuid: 'k15', difficulty: 15, climbedAt: at(3) }),
      fact({ boardType: 'moonboard', climbUuid: 'm17', difficulty: 17, climbedAt: at(4) }),
      fact({ climbUuid: 'k17', difficulty: 17, climbedAt: at(5) }),
    ];
    const rows = buildGradePyramid(prepare(facts));

    it('never merges a MoonBoard grade into another board’s row', () => {
      expect(rows).toEqual([
        { difficulty: 17, boardType: 'kilter', sends: 1, flashes: 0 },
        { difficulty: 17, boardType: 'moonboard', sends: 1, flashes: 0 },
        { difficulty: 16, boardType: 'kilter', sends: 1, flashes: 0 },
        { difficulty: 16, boardType: 'tension', sends: 1, flashes: 0 },
        { difficulty: 16, boardType: 'moonboard', sends: 1, flashes: 1 },
        { difficulty: 15, boardType: 'kilter', sends: 1, flashes: 0 },
      ]);
    });

    it.each([
      ['v-grade', ['V3+', 'V3', 'V3', 'V3', 'V2', 'V2']],
      ['font', ['6A+', '6A+', '6A', '6A', '6A', '5C']],
      ['both', ['V3+ / 6A+', 'V3 / 6A+', 'V3 / 6A', 'V3 / 6A', 'V2 / 6A', 'V2 / 5C']],
    ] as const)('labels each row on its board’s scale, alike labels adjacent (%s)', (format, labels) => {
      expect(rows.map((row) => formatGradeByDifficultyId(row.difficulty, format, row.boardType))).toEqual(labels);
    });
  });

  it('gives a NaN grade no row', () => {
    const facts = [fact({ difficulty: Number.NaN, climbedAt: at(0) }), fact({ climbUuid: 'b', climbedAt: at(1) })];
    expect(buildGradePyramid(prepare(facts))).toEqual([{ difficulty: 20, boardType: 'kilter', sends: 1, flashes: 0 }]);
  });
});
