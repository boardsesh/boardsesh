import { describe, expect, it } from 'vitest';
import { benchmarkGradeLabeller } from '../benchmark-grade-label';

// Difficulty ids on the shared scale: 10 4a, 11 4b, 12 4c, 16 6a, 17 6a+, 18 6b, 19 6b+, 20 6c,
// 21 6c+, 22 7a, 23 7a+.
const KILTER_IDS = [16, 17, 18, 19, 20, 21, 22, 23];

describe('benchmarkGradeLabeller', () => {
  it('splits the plus grades in the V format, as every other screen does', () => {
    const labelOf = benchmarkGradeLabeller(KILTER_IDS, 'v-grade', 'kilter');
    expect(KILTER_IDS.map(labelOf)).toEqual(['V3', 'V3+', 'V4', 'V4+', 'V5', 'V5+', 'V6', 'V7']);
  });

  it('still reads 4a, 4b and 4c as one V0', () => {
    const labelOf = benchmarkGradeLabeller([10, 11, 12], 'v-grade', 'kilter');
    expect([10, 11, 12].map(labelOf)).toEqual(['V0', 'V0', 'V0']);
  });

  it('keeps every Font grade apart', () => {
    const labelOf = benchmarkGradeLabeller(KILTER_IDS, 'font', 'kilter');
    expect(KILTER_IDS.map(labelOf)).toEqual(['6A', '6A+', '6B', '6B+', '6C', '6C+', '7A', '7A+']);
  });

  it('names the V grade and the Font grades it covers on the list in the both format', () => {
    const labelOf = benchmarkGradeLabeller([10, 12, 18, 19, 20], 'both', 'kilter');
    expect(labelOf(10)).toBe('V0 / 4A–4C');
    expect(labelOf(12)).toBe(labelOf(10));
    expect(labelOf(18)).toBe('V4 / 6B');
    expect(labelOf(19)).toBe('V4+ / 6B+');
    expect(labelOf(20)).toBe('V5 / 6C');
    // An id that was not on the list still gets its label.
    expect(labelOf(21)).toBe('V5+ / 6C+');
  });

  it('follows the board: MoonBoard 6A is V2 and 6A+ its only V3, while 6C and 6C+ are V5 and V5+', () => {
    const labelOf = benchmarkGradeLabeller([16, 17, 18, 19, 20, 21], 'v-grade', 'moonboard');
    expect([16, 17, 18, 19, 20, 21].map(labelOf)).toEqual(['V2', 'V3', 'V4', 'V4+', 'V5', 'V5+']);
  });

  it('reads an id off the scale as the id', () => {
    expect(benchmarkGradeLabeller([999], 'v-grade', 'kilter')(999)).toBe('999');
    expect(benchmarkGradeLabeller([999], 'both', 'kilter')(999)).toBe('999');
  });
});
