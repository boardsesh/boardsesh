import { describe, expect, it } from 'vitest';
import {
  BENCHMARKS_CLOSEST,
  BENCHMARKS_NO_LIST,
  BENCHMARKS_ONE_COMPLETE,
  BENCHMARKS_ONLY_ONE,
} from '../../../dev/fixtures/profile-benchmarks-data';
import { benchmarkModelOf, benchmarkSetupLabel, benchmarkSetupsOf, isSameBenchmarkSetup } from '../benchmark-model';

// The benchmark labels: in the V format 4a to 4c are one V0 row, and 6b and 6b+ are V4 and V4+.
const vGrade = 'v-grade' as const;
const fontGrade = 'font' as const;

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

  it('names the closest grade, 14 of 18 V4, and the overall count', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.term).toBe('verified');
    expect(model?.headline).toEqual({ kind: 'progress', grade: 'V4', done: 14, total: 18 });
    expect(model?.overall).toEqual({ done: 124, total: 267 });
  });

  it('merges ids that read alike in the climber format, and only those', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.rows.map((row) => row.label)).toEqual([
      'V0',
      'V1',
      'V2',
      'V3',
      'V3+',
      'V4',
      'V4+',
      'V5',
      'V5+',
      'V6',
      'V7',
      'V8',
      'V8+',
      'V9',
    ]);
    // 6b and 6b+ are two rows, V4 and V4+, as every other screen labels them.
    expect(model?.rows.find((row) => row.label === 'V4')).toEqual({
      difficulty: 18,
      maxDifficulty: 18,
      label: 'V4',
      done: 14,
      total: 18,
      complete: false,
    });
    expect(model?.rows.find((row) => row.label === 'V4+')).toEqual({
      difficulty: 19,
      maxDifficulty: 19,
      label: 'V4+',
      done: 9,
      total: 13,
      complete: false,
    });
    // 4a, 4b and 4c: one V0 row from the lowest id to the highest.
    expect(model?.rows[0]).toEqual({
      difficulty: 10,
      maxDifficulty: 12,
      label: 'V0',
      done: 15,
      total: 15,
      complete: true,
    });
    // In Font every id is its own grade, and "both" merges as V does, naming the Font span.
    expect(benchmarkModelOf(BENCHMARKS_CLOSEST, fontGrade)?.rows).toHaveLength(17);
    const both = benchmarkModelOf(BENCHMARKS_CLOSEST, 'both');
    expect(both?.rows).toHaveLength(14);
    expect(both?.rows[0].label).toBe('V0 / 4A–4C');
    expect(both?.headline).toEqual({ kind: 'progress', grade: 'V4 / 6B', done: 14, total: 18 });
  });

  it('picks the closest grade again on the merged rows', () => {
    // The server ranks ids; on merged labels the share can change, so the phone picks again.
    const merged = {
      ...BENCHMARKS_CLOSEST,
      grades: BENCHMARKS_CLOSEST.grades.filter((grade) => grade.difficulty <= 12),
    };
    const partial = {
      ...merged,
      grades: merged.grades.map((grade) =>
        grade.difficulty === 12 ? { ...grade, done: 0, completedOn: null } : grade,
      ),
    };
    expect(benchmarkModelOf(partial, vGrade)?.headline).toEqual({ kind: 'progress', grade: 'V0', done: 11, total: 15 });
    expect(benchmarkModelOf(partial, fontGrade)?.headline).toEqual({ kind: 'complete', grade: '4B' });
  });

  it('lists five grades on the card around the closest one', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V3', 'V3+', 'V4', 'V4+', 'V5']);
    expect(model?.cardRows.map((row) => row.complete)).toEqual([true, true, false, false, false]);
  });

  it('names a finished grade when nothing else is started, and lists the grades above it', () => {
    const model = benchmarkModelOf(BENCHMARKS_ONE_COMPLETE, vGrade);
    expect(model?.term).toBe('benchmark');
    expect(model?.headline).toEqual({ kind: 'complete', grade: 'V3+' });
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V3', 'V3+', 'V4', 'V4+', 'V5']);
  });

  it('reads one send as 1 of the grade', () => {
    const model = benchmarkModelOf(BENCHMARKS_ONLY_ONE, vGrade);
    expect(model?.headline).toEqual({ kind: 'progress', grade: 'V5', done: 1, total: 23 });
    expect(model?.overall).toEqual({ done: 1, total: 267 });
    expect(model?.cardRows.map((row) => row.label)).toEqual(['V4', 'V4+', 'V5', 'V5+', 'V6']);
  });

  it('carries the wall the list was fitted to, when the server names one', () => {
    expect(benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade)?.wall).toBeNull();
    const fitted = {
      ...BENCHMARKS_CLOSEST,
      setup: BENCHMARKS_CLOSEST.setup ? { ...BENCHMARKS_CLOSEST.setup, sizeId: 10, setIds: [1, 20] } : null,
    };
    expect(benchmarkModelOf(fitted, vGrade)?.wall).toEqual({ sizeId: 10, setIds: [1, 20] });
  });

  it('keeps every setup with a send for the picker, without their counts', () => {
    const model = benchmarkModelOf(BENCHMARKS_CLOSEST, vGrade);
    expect(model?.setup).toEqual({ boardType: 'kilter', layoutId: 1, angle: 40 });
    expect(benchmarkSetupsOf(BENCHMARKS_CLOSEST)).toEqual([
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
