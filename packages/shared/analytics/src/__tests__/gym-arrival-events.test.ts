import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import {
  GYM_ARRIVAL_EVENTS,
  gymArrivalAsked,
  gymArrivalAutoSwitched,
  gymArrivalCardShown,
  gymArrivalDismissed,
  gymArrivalFound,
  gymArrivalSwitched,
  gymArrivalUndone,
} from '../gym-arrival-events';

describe('gymArrivalFound', () => {
  it('builds the event with its two words, and drops anything else it is handed', () => {
    const input = { evidence: 'serial', outcome: 'switch', serial: '751737', gymUuid: 'gym' } as const;
    expect(gymArrivalFound(input)).toEqual({
      name: 'Gym Arrival Found',
      properties: { evidence: 'serial', outcome: 'switch' },
    });
  });

  it('shares no name with the cross-platform catalog', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    expect(Object.values(GYM_ARRIVAL_EVENTS).filter((name) => shared.has(name))).toEqual([]);
  });

  it('is exported from the package index', () => {
    expect(analytics.GYM_ARRIVAL_EVENTS).toBe(GYM_ARRIVAL_EVENTS);
    expect(analytics.gymArrivalFound).toBe(gymArrivalFound);
  });
});

describe('what the climber did with it', () => {
  // Everything a caller has at hand, which no event may carry.
  const secrets = { serial: '751737', gymUuid: 'gym', boardUuid: 'board', ssid: 'Guest', latitude: 51.5 };
  const found = { ...secrets, evidence: 'serial', outcome: 'switch', surface: 'home_card', automatic: true } as const;

  it.each([
    [gymArrivalCardShown(found), 'Card Shown', { evidence: 'serial', outcome: 'switch', surface: 'home_card' }],
    [gymArrivalSwitched(found), 'Switched', { evidence: 'serial', surface: 'home_card' }],
    [gymArrivalDismissed(found), 'Dismissed', { evidence: 'serial', surface: 'home_card' }],
    [gymArrivalAutoSwitched(found), 'Auto Switched', { evidence: 'serial' }],
    [gymArrivalAsked(found), 'Asked', { evidence: 'serial' }],
    [gymArrivalUndone(found), 'Undone', { evidence: 'serial', automatic: true }],
  ])('%# says so in closed words, and nothing else', (event, name, properties) => {
    expect(event).toEqual({ name: `Gym Arrival ${name}`, properties });
  });
});
