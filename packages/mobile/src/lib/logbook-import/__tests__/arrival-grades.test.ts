import { describe, expect, it } from 'vitest';
import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import { arrivalGrade, buildPyramid, PYRAMID_MAX_BARS, pyramidPeak, type PyramidBar } from '../arrival-grades';
import { ARRIVAL_STORY } from '../../../dev/fixtures/logbook-arrival';

function bar(label: string, count: number): PyramidBar {
  return { label, color: null, count, merged: false };
}

describe('arrivalGrade', () => {
  it('labels a difficulty in the climber format and colours it by V grade', () => {
    expect(arrivalGrade(24, 'kilter', 'v-grade')).toEqual({ label: 'V8', color: V_GRADE_COLORS.V8 });
    expect(arrivalGrade(24, 'kilter', 'font')?.label).toBe('7B');
  });

  it('rounds a fractional difficulty onto the scale', () => {
    expect(arrivalGrade(23.6, 'kilter', 'v-grade')?.label).toBe('V8');
  });

  it('is null for an ungraded or off-scale climb', () => {
    expect(arrivalGrade(null, 'kilter', 'v-grade')).toBeNull();
    expect(arrivalGrade(undefined, 'kilter', 'v-grade')).toBeNull();
    expect(arrivalGrade(999, 'kilter', 'v-grade')).toBeNull();
  });
});

describe('buildPyramid', () => {
  it('groups by V grade, hardest first, and merges the easiest past eight bars', () => {
    const bars = buildPyramid(ARRIVAL_STORY.gradeCounts, 'kilter', 'v-grade');
    expect(bars).toHaveLength(PYRAMID_MAX_BARS);
    expect(bars.map((entry) => entry.label)).toEqual(['V8', 'V7', 'V6', 'V5', 'V4', 'V3', 'V2', 'V0–V1']);
    expect(bars.map((entry) => entry.count)).toEqual([10, 14, 27, 52, 58, 46, 15, 16]);
    expect(bars.at(-1)).toMatchObject({ merged: true, color: V_GRADE_COLORS.V1 });
    expect(bars.slice(0, -1).every((entry) => !entry.merged)).toBe(true);
  });

  it('keeps every bar with eight grades or fewer', () => {
    const bars = buildPyramid(
      [
        { difficulty: 16, count: 4 },
        { difficulty: 18, count: 2 },
      ],
      'kilter',
      'v-grade',
    );
    expect(bars.map((entry) => entry.label)).toEqual(['V4', 'V3']);
    expect(bars.some((entry) => entry.merged)).toBe(false);
  });

  it('spans the Font grades a V grade covers', () => {
    const bars = buildPyramid(
      [
        { difficulty: 18, count: 3 },
        { difficulty: 19, count: 2 },
      ],
      'kilter',
      'font',
    );
    expect(bars).toEqual([{ label: '6B\u2009–\u20096B+', color: V_GRADE_COLORS.V4, count: 5, merged: false }]);
  });

  it('leaves out off-scale and empty counts', () => {
    expect(
      buildPyramid(
        [
          { difficulty: 999, count: 4 },
          { difficulty: 18, count: 0 },
        ],
        'kilter',
        'v-grade',
      ),
    ).toEqual([]);
  });

  it('never cuts a V grade label', () => {
    const bars = buildPyramid(ARRIVAL_STORY.gradeCounts, 'kilter', 'v-grade');
    for (const entry of bars) {
      expect(entry.label).toMatch(/^V\d+(–V\d+)?$/);
    }
  });
});

describe('pyramidPeak', () => {
  it('names the biggest bar', () => {
    expect(pyramidPeak([bar('V5', 3), bar('V4', 10), bar('V3', 4)])).toEqual(['V4']);
  });

  it('adds a neighbour holding at least 80% as many, easiest first', () => {
    expect(pyramidPeak([bar('V5', 9), bar('V4', 10), bar('V3', 4)])).toEqual(['V4', 'V5']);
    expect(pyramidPeak([bar('V5', 2), bar('V4', 10), bar('V3', 8)])).toEqual(['V3', 'V4']);
  });

  it('is empty with no bars', () => {
    expect(pyramidPeak([])).toEqual([]);
  });
});
