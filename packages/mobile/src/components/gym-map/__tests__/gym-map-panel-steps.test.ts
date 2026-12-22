import { describe, expect, it } from 'vitest';

import { detentAfterAdjust, GYM_MAP_PANEL_GEOMETRY, nextDetentOnTap } from '../gym-map-panel-steps';

describe('the gym map panel handle (verdict §10.1)', () => {
  it('steps up one height per tap and collapses from full to peek', () => {
    expect(nextDetentOnTap('low')).toBe('medium');
    expect(nextDetentOnTap('medium')).toBe('high');
    expect(nextDetentOnTap('high')).toBe('low');
  });

  it('expands on increment and collapses on decrement, stopping at the ends', () => {
    expect(detentAfterAdjust('low', 'increment')).toBe('medium');
    expect(detentAfterAdjust('medium', 'increment')).toBe('high');
    expect(detentAfterAdjust('high', 'increment')).toBe('high');
    expect(detentAfterAdjust('high', 'decrement')).toBe('medium');
    expect(detentAfterAdjust('medium', 'decrement')).toBe('low');
    expect(detentAfterAdjust('low', 'decrement')).toBe('low');
  });

  it('peeks 178 pt, halves the screen and stops 60 pt under the safe area', () => {
    expect(GYM_MAP_PANEL_GEOMETRY).toEqual({ lowVisible: 178, mediumFraction: 0.5, highGapBelowSafeTop: 60 });
  });
});
