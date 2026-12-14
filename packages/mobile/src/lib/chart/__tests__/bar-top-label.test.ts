// Issue #3779: the counts above the You -> Progress "Flash vs Redpoint" bars
// were clipped on a phone. Seven grade pairs across a 320pt card leave each bar
// about 13px wide, and gifted-charts boxes the top label to exactly one bar
// width, so "128" lost its digits. These pin the sizing decisions.
//
// Grades are NOT layed out here: they repeat across neighbouring bars and read
// better thinned out than rotated (#4164), which is `grade-bar-labels.ts`.
import { describe, expect, it } from 'vitest';
import { computeBarTopLabelLayout, longestBarValue, valueRangeWithLabelRoom } from '../bar-top-label';
import { CHART_LABEL_LINE_HEIGHT, estimateLabelWidth } from '../label-metrics';

/** A one-line label: its line plus the 2px gap to the bar. */
const FLAT_LABEL_EXTENT = CHART_LABEL_LINE_HEIGHT + 2;

describe('longestBarValue', () => {
  it('picks the value with the most digits, not the largest', () => {
    expect(longestBarValue([9, 128, 82])).toBe(128);
    expect(longestBarValue([])).toBe(0);
  });

  it('returns a count that is actually in the chart when every bar is one digit', () => {
    // Seeding the reduce with 0 used to hand back 0 here — same width, but a
    // number no bar was showing.
    expect(longestBarValue([9, 5, 3])).toBe(9);
    expect(longestBarValue([7])).toBe(7);
  });
});

describe('estimateLabelWidth', () => {
  it('grows with character count and with the accessibility font scale', () => {
    expect(estimateLabelWidth('7')).toBeLessThan(estimateLabelWidth('82'));
    expect(estimateLabelWidth('82')).toBeLessThan(estimateLabelWidth('128'));
    expect(estimateLabelWidth('128', 1.5)).toBeGreaterThan(estimateLabelWidth('128'));
  });

  it('charges the " / " separator less than three digits, which it is nowhere near', () => {
    // Overcharging it stacks a both-formats grade on bars wide enough to hold it.
    expect(estimateLabelWidth('V6 / 7A')).toBeLessThan(estimateLabelWidth('V6X7AXX'));
    expect(estimateLabelWidth('V6 / 7A')).toBeGreaterThan(estimateLabelWidth('V67A'));
  });
});

describe('computeBarTopLabelLayout', () => {
  it('leaves a single digit alone: no wider box, no rotation', () => {
    const layout = computeBarTopLabelLayout('7', 13, 16);
    expect(layout.rotated).toBe(false);
    expect(layout.width).toBe(13);
    expect(layout.left).toBe(0);
    expect(layout.extent).toBe(FLAT_LABEL_EXTENT);
  });

  it('borrows the gap beside the bar when that is enough room', () => {
    // "82" needs ~18px: more than a 16px bar, but the 22px column has it.
    const layout = computeBarTopLabelLayout('82', 16, 22);
    expect(layout.rotated).toBe(false);
    expect(layout.width).toBeGreaterThan(16);
    expect(layout.width).toBeLessThanOrEqual(22);
    // Re-centred over its own bar, so the box overhangs both sides evenly.
    expect(layout.left).toBe(Math.round((16 - layout.width) / 2));
  });

  it('stands a three-digit count vertical when the column is a phone-width 13px', () => {
    const layout = computeBarTopLabelLayout('128', 13, 16);
    expect(layout.rotated).toBe(true);
    // The box has to be at least as wide as the text or the glyphs clip before
    // the rotation ever happens.
    expect(layout.width).toBeGreaterThanOrEqual(estimateLabelWidth('128'));
    expect(layout.left).toBeLessThan(0);
    // Rotation pivots on the centre, so the label is lifted clear of the bar.
    expect(layout.marginBottom).toBeGreaterThan(2);
    // Stood on end, it reaches as high above the bar as the text is wide.
    expect(layout.extent).toBe(estimateLabelWidth('128') + 2);
  });

  it('does not rotate the same count once the chart is zoomed and bars are wide', () => {
    const layout = computeBarTopLabelLayout('128', 40, 46);
    expect(layout.rotated).toBe(false);
    expect(layout.extent).toBe(FLAT_LABEL_EXTENT);
  });

  it('rotates at a bar width that was fine, once accessibility text scales up', () => {
    expect(computeBarTopLabelLayout('128', 24, 30, 1).rotated).toBe(false);
    expect(computeBarTopLabelLayout('128', 24, 30, 1.5).rotated).toBe(true);
  });
});

describe('valueRangeWithLabelRoom', () => {
  it('stretches the range just enough to keep the label inside the plot', () => {
    // 122px plot, 18px label: the tallest bar gets 104px, so 3 maps to 3 * 122 / 104.
    const range = valueRangeWithLabelRoom(3, 122, 18);
    expect(range).toBeCloseTo((3 * 122) / 104);
    expect((122 * 3) / range).toBeCloseTo(104);
  });

  it('scales the same way for a big logbook, so 300 sends fill the plot like 3', () => {
    expect(valueRangeWithLabelRoom(300, 122, 18) / 300).toBeCloseTo(valueRangeWithLabelRoom(3, 122, 18) / 3);
  });

  it('never gives the label more than half the plot', () => {
    expect(valueRangeWithLabelRoom(10, 40, 35)).toBe(20);
  });

  it('falls back to the raw maximum when there is no plot or no data', () => {
    expect(valueRangeWithLabelRoom(5, 0, 18)).toBe(5);
    expect(valueRangeWithLabelRoom(0, 122, 18)).toBe(1);
  });
});
