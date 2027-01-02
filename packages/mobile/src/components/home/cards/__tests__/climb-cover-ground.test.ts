import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import { whiteContrast } from '@boardsesh/playlist-covers';
import { hexToOklch } from '@boardsesh/velvet-tokens';
import { describe, expect, it } from 'vitest';
import { COVER_STOP_LOCATIONS, gradeStops, type CoverStops } from '../climb-cover-ground';

const GROUNDS: [string, CoverStops][] = [
  ...Object.entries(V_GRADE_COLORS).map(([grade, color]): [string, CoverStops] => [grade, gradeStops(color)]),
  ['no grade', gradeStops(null)],
];
/** A Kilter route's start, hand, finish and foot. */
const HOLD_COLORS = ['#00FF00', '#00FFFF', '#FF00FF', '#FFAA00'];
/** Two colours' contrast, from each one's contrast with white. */
const contrast = (one: string, other: string) => {
  const ratio = whiteContrast(one) / whiteContrast(other);
  return Math.max(ratio, 1 / ratio);
};

describe('a climb cover’s ground', () => {
  it.each(GROUNDS)('carries white type from corner to corner: %s', (_name, stops) => {
    // A gradient between two colours is never lighter than the lighter of them.
    stops.forEach((stop) => expect(whiteContrast(stop)).toBeGreaterThanOrEqual(4.5));
  });

  it.each(GROUNDS)('is dark under the climb, so every lit hold stands out: %s', (_name, [, middle, end]) => {
    expect(COVER_STOP_LOCATIONS[1]).toBeLessThan(0.5);
    // As dark as the app's own dark surfaces, whatever a wall lights its holds in.
    expect(whiteContrast(middle)).toBeGreaterThanOrEqual(14);
    expect(whiteContrast(end)).toBeGreaterThanOrEqual(whiteContrast(middle));
    for (const hold of HOLD_COLORS) {
      expect(contrast(hold, middle)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(hold, end)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(Object.entries(V_GRADE_COLORS))('keeps its own grade’s hue in the corner: %s', (_grade, color) => {
    const drawn = hexToOklch(gradeStops(color)[0]);
    const own = hexToOklch(color);
    if (!drawn || !own) {
      throw new Error('a grade colour is a hex');
    }
    expect(Math.abs(drawn.hue - own.hue)).toBeLessThan(8);
  });

  it('is grey for a climb nobody graded', () => {
    const [corner] = gradeStops(undefined);
    expect(corner.slice(1, 3)).toBe(corner.slice(3, 5));
    expect(corner.slice(3, 5)).toBe(corner.slice(5, 7));
  });
});
