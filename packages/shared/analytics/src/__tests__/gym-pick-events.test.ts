import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import { GYM_PICK_EVENTS, gymPickOpened } from '../gym-pick-events';

describe('gymPickOpened', () => {
  it('builds the event with its three properties and nothing else', () => {
    expect(gymPickOpened({ surface: 'gym_page', bind: 'switched', position: 1 })).toEqual({
      name: 'Gym Pick Opened',
      properties: { surface: 'gym_page', bind: 'switched', position: 1 },
    });
  });

  it('keeps the position a small whole number', () => {
    expect(gymPickOpened({ surface: 'climbs', bind: 'same', position: 2.7 }).properties.position).toBe(2);
    expect(gymPickOpened({ surface: 'climbs', bind: 'same', position: -3 }).properties.position).toBe(0);
    expect(gymPickOpened({ surface: 'climbs', bind: 'same', position: 400 }).properties.position).toBe(49);
    expect(gymPickOpened({ surface: 'climbs', bind: 'same', position: Number.NaN }).properties.position).toBe(0);
  });

  it('shares no name with the cross-platform catalog', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    expect(shared.has(GYM_PICK_EVENTS.Opened)).toBe(false);
  });

  it('is exported from the package index', () => {
    expect(analytics.GYM_PICK_EVENTS).toBe(GYM_PICK_EVENTS);
    expect(analytics.gymPickOpened).toBe(gymPickOpened);
  });
});
