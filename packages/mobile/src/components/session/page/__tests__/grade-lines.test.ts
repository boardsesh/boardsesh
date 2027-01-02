import { describe, expect, it } from 'vitest';
import { GRADE_GAP, GRADE_WIDTH, gradeLines } from '../grade-lines';

const grades = (...sends: number[]) => sends.map((value) => ({ value }));
const widthFor = (count: number) => count * GRADE_WIDTH + (count - 1) * GRADE_GAP;

describe('gradeLines', () => {
  it('is one line as long as the grades fit, with nothing left open', () => {
    expect(gradeLines(grades(3, 1, 2), widthFor(3))).toEqual([{ parts: grades(3, 1, 2), open: null }]);
  });

  it('draws a second line to the scale of the first', () => {
    const [first, second] = gradeLines(grades(4, 3, 5, 1), widthFor(3));
    expect(first).toEqual({ parts: grades(4, 3, 5), open: null });
    // The room of the two grades that are missing, and of the 11 sends that the line has less.
    expect(second).toEqual({ parts: grades(1), open: { basis: widthFor(2), grow: 11 } });
  });

  it('leaves room on the first line when the second has more sends', () => {
    expect(gradeLines(grades(1, 1, 9, 1), widthFor(2)).map(({ open }) => open)).toEqual([{ basis: 0, grow: 8 }, null]);
  });

  it('still shows every grade before its width is known', () => {
    expect(gradeLines(grades(1, 2), 0)).toHaveLength(2);
  });
});
