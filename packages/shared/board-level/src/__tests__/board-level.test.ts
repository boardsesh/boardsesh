import { describe, expect, it } from 'vitest';
import {
  boardKey,
  crowdGrade,
  gradeBandForBoard,
  levelForBoard,
  usualRange,
  type BoardIdentity,
  type TrustedSend,
} from '../index';

const KILTER = { boardType: 'kilter', layoutId: 1 };
const NOW = Date.parse('2026-12-09T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function send(grade: number | null, daysAgo: number, board: BoardIdentity = KILTER): TrustedSend {
  return { ...board, grade, climbedAt: NOW - daysAgo * DAY_MS };
}

function dailySends(grades: readonly number[], board: BoardIdentity = KILTER): TrustedSend[] {
  return grades.flatMap((grade, day) => [send(grade, day, board), send(10, day, board)]);
}

describe('boardKey', () => {
  it('keeps board types and layouts apart while merging size, sets and angle', () => {
    const small = { ...KILTER, sizeId: 7, setIds: [1], angle: 30 };
    const large = { ...KILTER, sizeId: 8, setIds: [2, 1], angle: 50 };
    expect(boardKey(small)).toBe(boardKey(large));
    expect(boardKey({ boardType: 'kilter', layoutId: 1 })).not.toBe(boardKey({ boardType: 'kilter', layoutId: 8 }));
    expect(boardKey({ boardType: 'tension', layoutId: 10 })).not.toBe(boardKey({ boardType: 'tension', layoutId: 11 }));
    expect(boardKey({ boardType: 'tension', layoutId: 1 })).not.toBe(boardKey(KILTER));
  });
});

describe('crowdGrade', () => {
  it.each(['confirmed', 'provisional'])('takes the surfaced %s crowd grade', (confidence) => {
    expect(crowdGrade({ boardType: 'kilter', angle: 40, confidence, universalGrade: 20.2, localGrade: 18 })).toBe(20.2);
    expect(crowdGrade({ boardType: 'kilter', angle: 40, confidence, universalGrade: null, localGrade: 18.2 })).toBe(
      18.2,
    );
  });

  it.each(['setter_only', 'cross_angle_estimate', 'moonboard_angle_estimate', 'moonboard_wide_angle_estimate', null])(
    'rejects the %s tier',
    (confidence) => {
      expect(crowdGrade({ boardType: 'kilter', angle: 40, confidence, localGrade: 20 })).toBeNull();
    },
  );

  it.each([NaN, Infinity, -Infinity, 0, -20, 9.6, 33.4, 100])('rejects invalid crowd grade %s', (localGrade) => {
    expect(crowdGrade({ boardType: 'kilter', angle: 40, confidence: 'confirmed', localGrade })).toBeNull();
  });

  it('does not hide a corrupt universal grade behind the local grade', () => {
    expect(
      crowdGrade({ boardType: 'kilter', angle: 40, confidence: 'confirmed', universalGrade: NaN, localGrade: 20 }),
    ).toBeNull();
  });

  it('uses a real MoonBoard benchmark catalog grade only at its set angle', () => {
    const benchmark = {
      boardType: 'moonboard',
      angle: 40,
      setAngle: 40,
      catalogDifficulty: 18,
      benchmarkDifficulty: 18,
      confidence: 'moonboard_angle_estimate',
      localGrade: 20,
    };
    expect(crowdGrade(benchmark)).toBe(18);
    expect(crowdGrade({ ...benchmark, angle: 25 })).toBeNull();
    expect(crowdGrade({ ...benchmark, setAngle: null })).toBeNull();
    expect(crowdGrade({ ...benchmark, boardType: 'tension' })).toBeNull();
    expect(crowdGrade({ ...benchmark, catalogDifficulty: null })).toBeNull();
    expect(crowdGrade({ ...benchmark, confidence: 'confirmed', universalGrade: 19 })).toBe(19);
  });

  it.each([null, 0, -1, NaN, Infinity])('rejects invalid benchmark marker %s', (benchmarkDifficulty) => {
    expect(
      crowdGrade({
        boardType: 'moonboard',
        angle: 40,
        setAngle: 40,
        catalogDifficulty: 18,
        benchmarkDifficulty,
      }),
    ).toBeNull();
  });
});

describe('usualRange', () => {
  it('reproduces Anna’s V4, V5, V5, V4, V5, V5 as V4–V5', () => {
    expect(usualRange(dailySends([18, 20, 20, 18, 20, 20]), KILTER, { now: NOW })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 20,
    });
  });

  it('weights days equally even when one day carries many easier sends', () => {
    const sends = dailySends([18, 20, 20, 18, 20, 20]);
    sends.push(...Array.from({ length: 100 }, () => send(10, 0)));
    expect(usualRange(sends, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 20 });
  });

  it('rounds fractional model endpoints to the displayed difficulty IDs used by filters', () => {
    expect(usualRange(dailySends([20.4, 20.4, 20.4, 20.4, 20.4]), KILTER, { now: NOW })).toEqual({
      minDifficultyId: 20,
      maxDifficultyId: 20,
    });
    expect(usualRange(dailySends([18.4, 20.6, 20.6, 18.4, 20.6, 20.6]), KILTER, { now: NOW })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 21,
    });
  });

  it('requires three days and ten trusted sends within the selected days', () => {
    expect(usualRange(dailySends([18, 20, 20]), KILTER, { now: NOW })).toBeNull();
    expect(
      usualRange(
        Array.from({ length: 10 }, (_, index) => send(20, index % 2)),
        KILTER,
        { now: NOW },
      ),
    ).toBeNull();
    expect(
      usualRange(
        Array.from({ length: 10 }, (_, index) => send(20, index % 3)),
        KILTER,
        { now: NOW },
      ),
    ).toEqual({
      minDifficultyId: 20,
      maxDifficultyId: 20,
    });
  });

  it('uses the latest ten climbing days, with no weight for a discarded day', () => {
    const sends = dailySends(Array.from({ length: 10 }, () => 18));
    sends.push(...Array.from({ length: 100 }, () => send(28, 11)));
    expect(usualRange(sends, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 18 });

    const sparseRecentDays = Array.from({ length: 10 }, (_, day) => send(18, day));
    sparseRecentDays.push(...Array.from({ length: 100 }, () => send(28, 11)));
    expect(usualRange(sparseRecentDays, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 18 });
  });

  it('ignores another layout, another board, unknown grades, future sends and invalid dates', () => {
    const sends = [
      ...dailySends([18, 20, 20, 18, 20, 20]),
      ...dailySends([28, 28, 28, 28, 28], { boardType: 'kilter', layoutId: 8 }),
      ...dailySends([28, 28, 28, 28, 28], { boardType: 'moonboard', layoutId: 1 }),
      send(28, -1),
      send(null, 3),
      send(NaN, 3),
      send(100, 3),
      { ...send(28, 3), climbedAt: 'bad-date' },
    ];
    expect(usualRange(sends, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 20 });
  });

  it('dates imports by climbedAt and leaves sends older than ninety days out', () => {
    const recent = dailySends([18, 18, 18, 18, 18]);
    const imported = dailySends([28, 28, 28, 28, 28]).map((tick) => ({
      ...tick,
      climbedAt: timestampForTest(tick.climbedAt) - 100 * DAY_MS,
      importedAt: new Date(NOW).toISOString(),
    }));
    expect(usualRange([...recent, ...imported], KILTER, { now: NOW })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 18,
    });
    expect(usualRange(imported, KILTER, { now: NOW })).toBeNull();
  });

  it('includes the exact ninety-day boundary and groups calendar days in UTC', () => {
    const sends = [
      ...Array.from({ length: 4 }, () => send(18, 90)),
      ...Array.from({ length: 3 }, () => ({ ...send(20, 2), climbedAt: '2026-12-07T22:00:00-02:00' })),
      ...Array.from({ length: 3 }, () => ({ ...send(20, 0), climbedAt: '2026-12-08T23:30:00-02:00' })),
    ];
    expect(usualRange(sends, KILTER, { now: new Date(NOW) })).toEqual({ minDifficultyId: 18, maxDifficultyId: 20 });
    expect(usualRange(sends, KILTER, { now: NOW + 1 })).toBeNull();
  });

  it('uses visible records supplied by the owner without excluding private or imported sends', () => {
    const sends = dailySends([18, 20, 20, 18, 20, 20]).map((tick) => ({
      ...tick,
      audience: 'private',
      source: 'aurora',
    }));
    expect(usualRange(sends, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 20 });
  });

  it('does not mutate the caller’s sends and rejects an invalid clock', () => {
    const sends = Object.freeze(dailySends([18, 20, 20, 18, 20, 20]).map((tick) => Object.freeze(tick)));
    expect(usualRange(sends, KILTER, { now: NOW })).toEqual({ minDifficultyId: 18, maxDifficultyId: 20 });
    expect(usualRange(sends, KILTER, { now: NaN })).toBeNull();
  });
});

describe('gradeBandForBoard', () => {
  it('expands whole V labels and clamps at the known table boundaries', () => {
    expect(gradeBandForBoard('kilter', 20, 2, 1)).toEqual({ minDifficultyId: 16, maxDifficultyId: 22 });
    expect(gradeBandForBoard('kilter', 10, 2, 1)).toEqual({ minDifficultyId: 10, maxDifficultyId: 14 });
    expect(gradeBandForBoard('kilter', 33, 2, 1)).toEqual({ minDifficultyId: 31, maxDifficultyId: 33 });
  });

  it('uses MoonBoard’s V2 label for 6A without a cross-board sandbag offset', () => {
    expect(gradeBandForBoard('moonboard', 16, 0, 0)).toEqual({ minDifficultyId: 15, maxDifficultyId: 16 });
    expect(gradeBandForBoard('kilter', 16, 0, 0)).toEqual({ minDifficultyId: 16, maxDifficultyId: 17 });
    expect(gradeBandForBoard('moonboard', 16, 2, 1)).toEqual({ minDifficultyId: 10, maxDifficultyId: 17 });
  });

  it('rejects unsupported grades and invalid margins', () => {
    expect(gradeBandForBoard('kilter', NaN, 2, 1)).toBeNull();
    expect(gradeBandForBoard('kilter', 40, 2, 1)).toBeNull();
    expect(gradeBandForBoard('kilter', 20, -1, 1)).toBeNull();
    expect(gradeBandForBoard('kilter', 20, 2, 0.5)).toBeNull();
  });
});

describe('levelForBoard', () => {
  it('prefers the usual range to an older best send and a picked level', () => {
    expect(
      levelForBoard([...dailySends([18, 20, 20, 18, 20, 20]), send(28, 120)], KILTER, {
        now: NOW,
        pickedLevel: { minDifficultyId: 10, maxDifficultyId: 14 },
      }),
    ).toEqual({ minDifficultyId: 18, maxDifficultyId: 20, source: 'usual_range', bestDifficultyId: 28 });
  });

  it('falls back to two V labels below through one above the best trusted send on this board', () => {
    expect(levelForBoard([send(20, 120)], KILTER, { now: NOW })).toEqual({
      minDifficultyId: 16,
      maxDifficultyId: 22,
      source: 'best_send',
      bestDifficultyId: 20,
    });
  });

  it('accepts a trusted all-time best aggregate without changing the recent daily sample', () => {
    expect(levelForBoard([], KILTER, { now: NOW, bestDifficultyId: 20 })).toEqual({
      minDifficultyId: 16,
      maxDifficultyId: 22,
      source: 'best_send',
      bestDifficultyId: 20,
    });
    expect(levelForBoard(dailySends([18, 18, 18, 18, 18]), KILTER, { now: NOW, bestDifficultyId: 28 })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 18,
      source: 'usual_range',
      bestDifficultyId: 28,
    });
    expect(levelForBoard([send(22, 1)], KILTER, { now: NOW, bestDifficultyId: 20 })?.bestDifficultyId).toBe(22);
  });

  it('does not borrow another board or layout’s level', () => {
    expect(
      levelForBoard(dailySends([28, 28, 28, 28, 28]), { boardType: 'moonboard', layoutId: 1 }, { now: NOW }),
    ).toBeNull();
    expect(levelForBoard(dailySends([28, 28, 28, 28, 28]), { ...KILTER, layoutId: 8 }, { now: NOW })).toBeNull();
  });

  it('uses a valid picked band only with no trusted send and otherwise returns none', () => {
    expect(levelForBoard([], KILTER, { now: NOW, pickedLevel: { minDifficultyId: 18, maxDifficultyId: 22 } })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 22,
      source: 'picked',
      bestDifficultyId: null,
    });
    expect(levelForBoard([], KILTER, { now: NOW })).toBeNull();
    expect(
      levelForBoard([], KILTER, { now: NOW, pickedLevel: { minDifficultyId: 22, maxDifficultyId: 18 } }),
    ).toBeNull();
    expect(
      levelForBoard([], KILTER, { now: NOW, pickedLevel: { minDifficultyId: NaN, maxDifficultyId: 22 } }),
    ).toBeNull();
    expect(levelForBoard([], KILTER, { now: NaN, bestDifficultyId: 20 })).toBeNull();
  });
});

function timestampForTest(date: string | number | Date): number {
  return typeof date === 'number' ? date : new Date(date).getTime();
}
