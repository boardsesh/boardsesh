import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import { GYM_ARRIVAL_EVENTS, gymArrivalFound } from '../gym-arrival-events';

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
    expect(shared.has(GYM_ARRIVAL_EVENTS.Found)).toBe(false);
  });

  it('is exported from the package index', () => {
    expect(analytics.GYM_ARRIVAL_EVENTS).toBe(GYM_ARRIVAL_EVENTS);
    expect(analytics.gymArrivalFound).toBe(gymArrivalFound);
  });
});
