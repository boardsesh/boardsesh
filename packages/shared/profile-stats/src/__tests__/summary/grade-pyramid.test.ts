import { describe, expect, it } from 'vitest';
import { buildGradePyramid } from '../../summary/grade-pyramid';
import { establishedClimber, fact, prepare, typicalClimber, utc } from './fixtures';

const at = (minute: number) => utc(2026, 12, 3, 7, minute);

describe('buildGradePyramid', () => {
  it('builds the typical climber: three grades, hardest first, flashes split out', () => {
    expect(buildGradePyramid(prepare(typicalClimber()))).toEqual([
      { difficulty: 20, sends: 1, flashes: 0 },
      { difficulty: 18, sends: 3, flashes: 1 },
      { difficulty: 16, sends: 2, flashes: 1 },
    ]);
  });

  it('builds the established climber: eight grades, distinct climbs per grade', () => {
    expect(buildGradePyramid(prepare(establishedClimber()))).toEqual([
      { difficulty: 26, sends: 19, flashes: 2 },
      { difficulty: 24, sends: 20, flashes: 2 },
      { difficulty: 22, sends: 20, flashes: 3 },
      { difficulty: 20, sends: 19, flashes: 3 },
      { difficulty: 18, sends: 19, flashes: 3 },
      { difficulty: 16, sends: 19, flashes: 3 },
      { difficulty: 14, sends: 19, flashes: 3 },
      { difficulty: 12, sends: 19, flashes: 3 },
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
    expect(buildGradePyramid(prepare(repeats))).toEqual([{ difficulty: 20, sends: 1, flashes: 0 }]);
  });

  it('counts a climb sent at two angles once per grade, as userProfileStats does', () => {
    const facts = [
      fact({ angle: 40, difficulty: 20, status: 'flash', climbedAt: at(0) }),
      fact({ angle: 45, difficulty: 22, climbedAt: at(1) }),
      fact({ angle: 50, difficulty: 22, climbedAt: at(2) }),
    ];
    expect(buildGradePyramid(prepare(facts))).toEqual([
      { difficulty: 22, sends: 1, flashes: 0 },
      { difficulty: 20, sends: 1, flashes: 1 },
    ]);
  });

  it('keeps the same climb uuid on two boards apart', () => {
    const facts = [fact({ climbedAt: at(0) }), fact({ boardType: 'tension', climbedAt: at(1) })];
    expect(buildGradePyramid(prepare(facts))).toEqual([{ difficulty: 20, sends: 2, flashes: 0 }]);
  });
});
