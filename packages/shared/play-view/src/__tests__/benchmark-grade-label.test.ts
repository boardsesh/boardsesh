import { describe, expect, it } from 'vitest';
import { benchmarkGradeLabeller } from '../benchmark-grade-label';

// Difficulty ids on the shared scale: 16 6a, 17 6a+, 18 6b, 19 6b+, 20 6c, 21 6c+, 22 7a, 23 7a+.
const KILTER_IDS = [16, 17, 18, 19, 20, 21, 22, 23];

describe('benchmarkGradeLabeller', () => {
  it('names 6b and 6b+ both V4 in the V format, with no plus label anywhere', () => {
    const labelOf = benchmarkGradeLabeller(KILTER_IDS, 'v-grade', 'kilter');
    expect(KILTER_IDS.map(labelOf)).toEqual(['V3', 'V3', 'V4', 'V4', 'V5', 'V5', 'V6', 'V7']);
  });

  it('keeps every Font grade apart', () => {
    const labelOf = benchmarkGradeLabeller(KILTER_IDS, 'font', 'kilter');
    expect(KILTER_IDS.map(labelOf)).toEqual(['6A', '6A+', '6B', '6B+', '6C', '6C+', '7A', '7A+']);
  });

  it('names the V grade and the Font grades it covers on the list in the both format', () => {
    const labelOf = benchmarkGradeLabeller([18, 19, 20, 22], 'both', 'kilter');
    expect(labelOf(18)).toBe('V4 / 6B – 6B+');
    expect(labelOf(19)).toBe(labelOf(18));
    // Only 6c of V5 is on this list, so the span is the one grade.
    expect(labelOf(20)).toBe('V5 / 6C');
    expect(labelOf(22)).toBe('V6 / 7A');
    // An id that was not on the list still gets its V grade.
    expect(labelOf(21)).toBe('V5');
  });

  it('follows the board: MoonBoard has one V3 (6A+), and its 6B and 6B+ are still one V4', () => {
    const labelOf = benchmarkGradeLabeller([16, 17, 18, 19], 'v-grade', 'moonboard');
    expect([16, 17, 18, 19].map(labelOf)).toEqual(['V2', 'V3', 'V4', 'V4']);
  });

  it('reads an id off the scale as the id', () => {
    expect(benchmarkGradeLabeller([999], 'v-grade', 'kilter')(999)).toBe('999');
    expect(benchmarkGradeLabeller([999], 'both', 'kilter')(999)).toBe('999');
  });
});
