import { describe, expect, it } from 'vitest';

import {
  detentAfterAdjust,
  GYM_MAP_PANEL_GEOMETRY,
  gymMapSuggestionsBottom,
  nextDetentOnTap,
  panelAfterPick,
  panelAfterSearchPick,
} from '../gym-map-panel-steps';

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

  it('has no peek without a map: full steps back to half, half is the floor', () => {
    expect(nextDetentOnTap('high', false)).toBe('medium');
    expect(nextDetentOnTap('medium', false)).toBe('high');
    expect(detentAfterAdjust('high', 'decrement', false)).toBe('medium');
    expect(detentAfterAdjust('medium', 'decrement', false)).toBe('medium');
  });

  it('nudges to half only for a pin tap at peek; a row tap never moves the panel', () => {
    expect(panelAfterPick('map_pin', 'low')).toEqual({ detent: 'medium', nudge: true });
    expect(panelAfterPick('map_pin', 'medium')).toEqual({ detent: 'medium', nudge: false });
    expect(panelAfterPick('map_pin', 'high')).toEqual({ detent: 'high', nudge: false });
    expect(panelAfterPick('list', 'low')).toEqual({ detent: 'low', nudge: false });
    expect(panelAfterPick('list', 'high')).toEqual({ detent: 'high', nudge: false });
  });

  it('goes back after a search pick to the height before the search, peek raised to half', () => {
    expect(panelAfterSearchPick('low')).toBe('medium');
    expect(panelAfterSearchPick('medium')).toBe('medium');
    expect(panelAfterSearchPick('high')).toBe('high');
  });

  it('peeks 178 pt, halves the screen and stops 60 pt under the safe area', () => {
    expect(GYM_MAP_PANEL_GEOMETRY).toEqual({ lowVisible: 178, mediumFraction: 0.5, highGapBelowSafeTop: 60 });
  });
});

describe('gymMapSuggestionsBottom', () => {
  it("ends the suggestions at the full panel's bottom, measured from the search field", () => {
    // 874 pt window, 336 pt keyboard, 62 pt safe top: the panel runs 122..538, the field starts 44 pt down.
    expect(gymMapSuggestionsBottom(874 - 336, 62)).toBe(538 - 122 - 44);
  });
});
