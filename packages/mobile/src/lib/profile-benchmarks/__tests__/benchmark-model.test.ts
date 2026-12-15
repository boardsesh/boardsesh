import { describe, expect, it } from 'vitest';
import {
  BENCHMARKS_CLOSEST,
  BENCHMARKS_NO_LIST,
  BENCHMARKS_ONE_COMPLETE,
  BENCHMARKS_ONLY_ONE,
} from '../../../dev/fixtures/profile-benchmarks-data';
import { benchmarkModelOf, benchmarkSetupLabel, isSameBenchmarkSetup } from '../benchmark-model';

// The shared Aurora scale in V-grades: two ids read alike from V0 to V5, as in the app.
const V_GRADE: Record<number, string> = {
  10: 'V0',
  11: 'V0',
  12: 'V0',
  13: 'V1',
  14: 'V1',
  15: 'V2',
  16: 'V3',
  17: 'V3',
  18: 'V4',
  19: 'V4',
  20: 'V5',
  21: 'V5',
  22: 'V6',
  23: 'V7',
  24: 'V8',
  25: 'V8',
  26: 'V9',
};
const vGrade = (difficulty: number) => V_GRADE[difficulty] ?? `#${difficulty}`;
const fontGrade = (difficulty: number) => `f${difficulty}`;

describe('benchmarkModelOf', () => {
  it('draws nothing without an answer, a setup or a benchmark send', () => {
    expect(benchmarkModelOf(null, vGrade)).toBeNull();
    expect(benchmarkModelOf(BENCHMARKS_NO_LIST, vGrade)).toBeNull();
    const noSends = {
      ...BENCHMARKS_ONLY_ONE,
      grades: BENCHMARKS_ONLY_ONE.grades.map((grade) => ({ ...grade, done: 0 })),
    };
    expect(benchmarkModelOf(noSends, vGrade)).toBeNull();
  });

  it('merges ids that read alike, so the closest grade is 23 of 31 V4', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.term).toBe('verified');
    expect(model?.headline).toEqual({ kind: 'progress', grade: 'V4', done: 23, total: 31 });
    expect(model?.overall).toEqual({ done: 115, total: 247 });
    expect(model?.rows.map((row) => row.label)).toEqual(['V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9']);
    expect(model?.rows.find((row) => row.label === 'V3')).toMatchObject({
      difficulty: 16,
      done: 28,
      total: 28,
      complete: true,
    });
  });

  it('picks the closest grade again on the labels the climber reads', () => {
    // In Font each id is its own grade: 12 of 15 at 6b beats 11 of 16 at 6b+.
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, fontGrade);
    expect(model?.headline).toEqual({ kind: 'progress', grade: 'f18', done: 12, total: 15 });
    expect(model?.rows).toHaveLength(17);
  });

  it('lists five grades on the card around the closest one', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V2', 'V3', 'V4', 'V5', 'V6']);
    expect(model?.cardRows.map((row) => row.complete)).toEqual([true, true, false, false, false]);
  });

  it('names a finished grade when nothing else is started', () => {
    const model = benchmarkModelOf(BENCHMARKS_ONE_COMPLETE, vGrade);
    expect(model?.term).toBe('benchmark');
    expect(model?.headline).toEqual({ kind: 'complete', grade: 'V3' });
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V2', 'V3', 'V4', 'V5']);
  });

  it('reads one send as 1 of the grade', () => {
    const model = benchmarkModelOf(BENCHMARKS_ONLY_ONE, vGrade);
    expect(model?.headline).toEqual({ kind: 'progress', grade: 'V5', done: 1, total: 38 });
    expect(model?.overall).toEqual({ done: 1, total: 247 });
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V3', 'V4', 'V5', 'V6', 'V7']);
  });

  it('keeps every setup with a send for the picker, without their counts', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.setup).toEqual({ boardType: 'kilter', layoutId: 1, angle: 40 });
    expect(model?.setups).toEqual([
      { boardType: 'kilter', layoutId: 1, angle: 40 },
      { boardType: 'kilter', layoutId: 1, angle: 45 },
      { boardType: 'kilter', layoutId: 1, angle: 50 },
    ]);
  });
});

describe('benchmarkSetupLabel', () => {
  it('names the board, its layout and the angle', () => {
    expect(benchmarkSetupLabel({ boardType: 'kilter', layoutId: 1, angle: 40 })).toBe('Kilter Original · 40°');
    expect(benchmarkSetupLabel({ boardType: 'tension', layoutId: 10, angle: 25 })).toBe('Tension Mirror · 25°');
  });

  it('leaves out a layout this build does not know', () => {
    expect(benchmarkSetupLabel({ boardType: 'kilter', layoutId: 9999, angle: 40 })).toBe('Kilter · 40°');
  });
});

describe('isSameBenchmarkSetup', () => {
  it('compares board, layout and angle', () => {
    const setup = { boardType: 'kilter', layoutId: 1, angle: 40 };
    expect(isSameBenchmarkSetup(setup, { ...setup })).toBe(true);
    expect(isSameBenchmarkSetup(setup, { ...setup, angle: 45 })).toBe(false);
    expect(isSameBenchmarkSetup(setup, { ...setup, layoutId: 8 })).toBe(false);
    expect(isSameBenchmarkSetup(setup, { ...setup, boardType: 'tension' })).toBe(false);
  });
});
