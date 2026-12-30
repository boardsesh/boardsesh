import { describe, expect, it } from 'vite-plus/test';
import {
  levelFromSends,
  pickedBand,
  usualRange,
  withGradeAbove,
  type SendDay,
} from '../services/board-level/level-rules';

const NOW = new Date('2026-12-09T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const dayAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString().slice(0, 10);

/** One day per grade, today first. */
const daysAt = (hardest: number[], sendCount = 4): SendDay[] =>
  hardest.map((hardestDifficulty, index) => ({ day: dayAgo(index), hardestDifficulty, sendCount }));

// Difficulty ids: V3 = 16, 17; V4 = 18, 19; V5 = 20, 21; V6 = 22; V7 = 23.
describe('usualRange', () => {
  it('reads V4, V5, V5, V4, V5, V5 as V4 to V5', () => {
    expect(usualRange(daysAt([18, 20, 20, 18, 20, 20]), 'kilter', NOW)).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 21,
    });
  });

  it('gives whole V grades for a climber whose days all end on one font grade', () => {
    expect(usualRange(daysAt([20.4, 20.4, 20.4]), 'kilter', NOW)).toEqual({ minDifficultyId: 20, maxDifficultyId: 21 });
  });

  it('counts a day once, however many climbs it holds', () => {
    const sendDays = daysAt([18, 20, 20, 18, 20, 20]);
    sendDays[0].sendCount = 500;
    expect(usualRange(sendDays, 'kilter', NOW)).toEqual({ minDifficultyId: 18, maxDifficultyId: 21 });
  });

  it('needs three days and ten sends', () => {
    expect(usualRange(daysAt([20, 20], 50), 'kilter', NOW)).toBeNull();
    expect(usualRange(daysAt([20, 20, 20], 3), 'kilter', NOW)).toBeNull();
    expect(usualRange(daysAt([20, 20, 20], 4), 'kilter', NOW)).not.toBeNull();
  });

  it('uses the last ten days and drops anything older than 90 days or in the future', () => {
    const lastTen = daysAt(Array.from({ length: 10 }, () => 18));
    const eleventh = { day: dayAgo(11), hardestDifficulty: 28, sendCount: 100 };
    expect(usualRange([eleventh, ...lastTen], 'kilter', NOW)).toEqual({ minDifficultyId: 18, maxDifficultyId: 19 });

    const onDay = (days: number) => ({ day: dayAgo(days), hardestDifficulty: 20, sendCount: 5 });
    expect(usualRange([onDay(1), onDay(2), onDay(90)], 'kilter', NOW)).not.toBeNull();
    expect(usualRange([onDay(1), onDay(2), onDay(91)], 'kilter', NOW)).toBeNull();
    expect(usualRange([onDay(1), onDay(2), onDay(-1)], 'kilter', NOW)).toBeNull();
  });
});

describe('levelFromSends', () => {
  it('has no level without a send', () => {
    expect(levelFromSends([], 'kilter', NOW)).toBeNull();
  });

  it('goes from two grades below the best send to one above when there is no usual range', () => {
    expect(levelFromSends([{ day: '2024-01-01', hardestDifficulty: 20, sendCount: 1 }], 'kilter', NOW)).toEqual({
      minDifficultyId: 16,
      maxDifficultyId: 22,
      source: 'BEST_SEND',
      bestDifficultyId: 20,
    });
  });

  it('prefers the usual range and still reports an older best send', () => {
    const sendDays = [...daysAt([18, 20, 20, 18, 20, 20]), { day: '2024-01-01', hardestDifficulty: 28, sendCount: 1 }];
    expect(levelFromSends(sendDays, 'kilter', NOW)).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 21,
      source: 'USUAL_RANGE',
      bestDifficultyId: 28,
    });
  });

  it('stops at both ends of the grade table', () => {
    const bestAt = (hardestDifficulty: number) =>
      levelFromSends([{ day: '2024-01-01', hardestDifficulty, sendCount: 1 }], 'kilter', NOW);
    expect(bestAt(10)?.minDifficultyId).toBe(10);
    expect(bestAt(33)?.maxDifficultyId).toBe(33);
  });

  it('uses the V labels of the board: 6A is V2 on MoonBoard and V3 elsewhere', () => {
    const sends = [{ day: '2024-01-01', hardestDifficulty: 16, sendCount: 1 }];
    // V0 to V3 (17) and V1 (13) to V4 (19).
    expect(levelFromSends(sends, 'moonboard', NOW)).toMatchObject({ minDifficultyId: 10, maxDifficultyId: 17 });
    expect(levelFromSends(sends, 'kilter', NOW)).toMatchObject({ minDifficultyId: 13, maxDifficultyId: 19 });
  });
});

describe('pickedBand', () => {
  it('widens to whole V grades', () => {
    expect(pickedBand('kilter', { minDifficultyId: 19, maxDifficultyId: 20 })).toEqual({
      minDifficultyId: 18,
      maxDifficultyId: 21,
    });
  });

  it('refuses a band upside down or outside the grade table', () => {
    expect(pickedBand('kilter', { minDifficultyId: 20, maxDifficultyId: 18 })).toBeNull();
    expect(pickedBand('kilter', { minDifficultyId: 0, maxDifficultyId: 18 })).toBeNull();
    expect(pickedBand('kilter', { minDifficultyId: 18, maxDifficultyId: 99 })).toBeNull();
  });
});

describe('withGradeAbove', () => {
  it('adds the next V grade, by the labels of the board', () => {
    expect(withGradeAbove('kilter', { minDifficultyId: 20, maxDifficultyId: 21 })).toEqual({
      minDifficultyId: 20,
      maxDifficultyId: 22,
    });
    // V1 to V2: V2 ends on 16 on a MoonBoard and on 15 elsewhere, and V3 on 17 on both.
    expect(withGradeAbove('moonboard', { minDifficultyId: 13, maxDifficultyId: 16 }).maxDifficultyId).toBe(17);
    expect(withGradeAbove('kilter', { minDifficultyId: 13, maxDifficultyId: 15 }).maxDifficultyId).toBe(17);
  });

  it('stays at the top of the grade table', () => {
    expect(withGradeAbove('kilter', { minDifficultyId: 32, maxDifficultyId: 33 }).maxDifficultyId).toBe(33);
  });
});
