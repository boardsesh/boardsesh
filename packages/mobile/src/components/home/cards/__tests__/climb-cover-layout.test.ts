import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import { whiteContrast } from '@boardsesh/playlist-covers';
import { describe, expect, it } from 'vitest';
import { heavyTextWidth } from '../../../playlist/playlist-grade-cover-layout';
import { COVER_GRADE, TRENDING_STOPS, climbCoverLayout, gradeStops, type CoverStops } from '../climb-cover-layout';

const GRADES = Object.entries(V_GRADE_COLORS);
/** A narrow spray wall, a 7x10 Homewall, a 12x12 Kilter and a wide spray wall. */
const ASPECTS = [0.5, 0.7, 1, 1.5, 2.2];
const SIZE = 160;
const INSET = 8;

// Trending's covers: the gold of New Verified climbs has nothing printed on it.
describe('a cover’s ground', () => {
  it.each([
    ...GRADES.map(([grade, color]): [string, CoverStops] => [grade, gradeStops(color)]),
    ['no grade', gradeStops(null)],
  ])('carries white type from corner to corner: %s', (_name, stops) => {
    // A gradient between two colours is never lighter than the lighter of them.
    stops.forEach((stop) => expect(whiteContrast(stop)).toBeGreaterThanOrEqual(4.5));
  });

  it('is the list’s own colour for a climb nobody graded, or a colour off the scale', () => {
    expect(gradeStops(null)).toBe(TRENDING_STOPS);
    expect(gradeStops(undefined)).toBe(TRENDING_STOPS);
    expect(gradeStops('#123456')).toBe(TRENDING_STOPS);
  });

  it('tells the grades most climbers see apart', () => {
    const covers = ['V3', 'V4', 'V5', 'V6', 'V7'].map((grade) =>
      gradeStops(V_GRADE_COLORS[grade as keyof typeof V_GRADE_COLORS]).join(),
    );
    expect(new Set(covers).size).toBe(covers.length);
  });
});

describe('where the climb stands', () => {
  const cases = ASPECTS.flatMap((aspect) =>
    [...GRADES.map(([grade]) => grade), 'V4+', 'V10+'].map((grade) => ({ aspect, grade })),
  );

  it.each(cases)(
    '$grade and a board $aspect wide per tall never touch, and the board stays whole',
    ({ aspect, grade }) => {
      const { plate, grade: lockup } = climbCoverLayout({ size: SIZE, aspect, grade });
      expect(plate.width / plate.height).toBeCloseTo(aspect, 5);
      expect(plate.left).toBeGreaterThanOrEqual(INSET - 1e-6);
      expect(plate.top).toBeGreaterThanOrEqual(INSET - 1e-6);
      expect(plate.left + plate.width).toBeLessThanOrEqual(SIZE - INSET + 1e-6);
      expect(plate.top + plate.height).toBeLessThanOrEqual(SIZE - INSET + 1e-6);
      if (!lockup) {
        throw new Error('a graded cover has room for its grade');
      }
      const { left, top, lineHeight, fontSize, letterSpacing } = COVER_GRADE;
      if (lockup.isAcross) {
        expect(plate.top).toBeGreaterThanOrEqual(top + lineHeight);
      } else {
        expect(left + lockup.width).toBeLessThan(plate.left);
        // And it is not shrunk to get there.
        expect(lockup.width).toBeGreaterThanOrEqual(heavyTextWidth(grade, fontSize, letterSpacing) - 1e-6);
      }
    },
  );

  it('is beside the grade for a tall board and under it for a wide one', () => {
    expect(climbCoverLayout({ size: SIZE, aspect: 0.6, grade: 'V5' }).grade?.isAcross).toBe(false);
    expect(climbCoverLayout({ size: SIZE, aspect: 1, grade: 'V5' }).grade?.isAcross).toBe(true);
  });

  it.each(ASPECTS)('is the middle of a cover without a grade: %s', (aspect) => {
    const { plate, grade } = climbCoverLayout({ size: 104, aspect, grade: null });
    expect(grade).toBeNull();
    expect(plate.left + plate.width / 2).toBeCloseTo(52, 5);
    expect(plate.top + plate.height / 2).toBeCloseTo(52, 5);
    expect(Math.max(plate.width, plate.height)).toBeCloseTo(88, 5);
  });
});
