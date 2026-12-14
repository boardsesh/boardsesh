import { describe, expect, it } from 'vitest';
import { buildCountAxisScale, DEFAULT_MAX_COUNT_AXIS_SECTIONS } from '../count-axis';

describe('buildCountAxisScale', () => {
  it('draws 0 and 1 when the biggest count is 1', () => {
    expect(buildCountAxisScale(1)).toEqual({ maxValue: 1, stepValue: 1, noOfSections: 1, ticks: [0, 1] });
  });

  it('stops at the biggest count when it fits in single steps', () => {
    expect(buildCountAxisScale(3)).toEqual({ maxValue: 3, stepValue: 1, noOfSections: 3, ticks: [0, 1, 2, 3] });
    expect(buildCountAxisScale(5).ticks).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('treats an empty or broken maximum as 1', () => {
    for (const maxCount of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildCountAxisScale(maxCount).ticks).toEqual([0, 1]);
    }
  });

  it('rounds a fractional maximum up to a whole count', () => {
    expect(buildCountAxisScale(0.4).ticks).toEqual([0, 1]);
    expect(buildCountAxisScale(2.2).ticks).toEqual([0, 1, 2, 3]);
  });

  it('moves to the next readable step once single steps run out of bands', () => {
    expect(buildCountAxisScale(7).ticks).toEqual([0, 2, 4, 6, 8]);
    expect(buildCountAxisScale(11).ticks).toEqual([0, 5, 10, 15]);
    expect(buildCountAxisScale(37).ticks).toEqual([0, 10, 20, 30, 40]);
    expect(buildCountAxisScale(110).ticks).toEqual([0, 25, 50, 75, 100, 125]);
    expect(buildCountAxisScale(1840).ticks).toEqual([0, 500, 1000, 1500, 2000]);
  });

  it('keeps every tick whole and the top tick within one step of the maximum', () => {
    for (let maxCount = 1; maxCount <= 2500; maxCount += 1) {
      const scale = buildCountAxisScale(maxCount);
      expect(scale.ticks.every(Number.isInteger)).toBe(true);
      expect(scale.noOfSections).toBeLessThanOrEqual(DEFAULT_MAX_COUNT_AXIS_SECTIONS);
      expect(scale.maxValue).toBeGreaterThanOrEqual(maxCount);
      expect(scale.maxValue - maxCount).toBeLessThan(scale.stepValue);
      expect(scale.ticks.at(-1)).toBe(scale.maxValue);
    }
  });

  it('honours a smaller band limit', () => {
    expect(buildCountAxisScale(7, 2)).toEqual({ maxValue: 10, stepValue: 5, noOfSections: 2, ticks: [0, 5, 10] });
  });
});
