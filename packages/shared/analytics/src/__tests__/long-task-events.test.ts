import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import { LONG_TASK_EVENTS, longTaskEnded } from '../long-task-events';

const task = {
  kind: 'video-post',
  outcome: 'done',
  durationMs: 42_000,
  via: 'system-card',
  wasAway: true,
  endedAway: false,
  pausedBySystem: false,
  waited: true,
  origin: 'user',
} as const;

describe('a long task that ended', () => {
  it('says only what the contract lists', () => {
    const extra = { ...task, id: 'video-post:123', title: 'Proud Mary', reason: 'No signal' };
    expect(longTaskEnded(extra)).toEqual({
      name: 'Long Task Ended',
      properties: {
        kind: 'video-post',
        outcome: 'done',
        duration_s: 30,
        tier: 'keeps-going',
        via: 'system-card',
        was_away: true,
        ended_away: false,
        paused_by_system: false,
        waited: true,
        origin: 'user',
      },
    });
  });

  it('has no via for one that needed the app open', () => {
    const { properties } = longTaskEnded({ ...task, via: null });
    expect(properties.tier).toBe('needs-app-open');
    expect(properties).not.toHaveProperty('via');
  });

  it.each([
    [-5_000, 0],
    [4_999, 0],
    [5_000, 5],
    [59_999, 30],
    [60_000, 60],
    [1_799_000, 600],
    [86_400_000, 10_800],
  ])('buckets %i ms as %i s', (durationMs, bucket) => {
    expect(longTaskEnded({ ...task, durationMs }).properties.duration_s).toBe(bucket);
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(shared).not.toContain(LONG_TASK_EVENTS.Ended);
  });
});
