import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import { PROFILE_CHART_IDS, PROFILE_TAB_IDS } from '../profile-events';

describe('profile baseline events', () => {
  it('registers both event names', () => {
    expect(SHARED_EVENTS.ProfileTabSwitched).toBe('Profile Tab Switched');
    expect(SHARED_EVENTS.ProfileChartInteracted).toBe('Profile Chart Interacted');
  });

  it('keeps every registry value unique', () => {
    const values = Object.values(SHARED_EVENTS);
    expect(new Set(values).size).toBe(values.length);
  });

  it('lists the five sub-tabs and five charts with no duplicates', () => {
    expect(PROFILE_TAB_IDS).toEqual(['progress', 'sessions', 'logbook', 'climbs', 'social']);
    expect(PROFILE_CHART_IDS).toHaveLength(5);
    expect(new Set(PROFILE_CHART_IDS).size).toBe(PROFILE_CHART_IDS.length);
  });
});
