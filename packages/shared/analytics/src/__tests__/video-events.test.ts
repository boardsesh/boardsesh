import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  COMPARE_EVENTS,
  compareMoveLinedUp,
  compareOpened,
  comparePickFailed,
  compareReelStarted,
} from '../video-events';

describe('Compare events', () => {
  it('sends closed values and small counts, and nothing else', () => {
    expect(compareOpened({ surface: 'logbook', source: 'saved', against: 'try', mode: 'ghost', moves: 3 })).toEqual({
      name: 'Compare Opened',
      properties: { surface: 'logbook', source: 'saved', against: 'try', mode: 'ghost', moves: 3 },
    });
    expect(compareMoveLinedUp({ mode: 'split', moves: 400 }).properties).toEqual({ mode: 'split', moves: 20 });
    expect(compareMoveLinedUp({ mode: 'split', moves: Number.NaN }).properties.moves).toBe(0);
    expect(comparePickFailed('unreadable').properties).toEqual({ reason: 'unreadable' });
    expect(compareReelStarted({ surface: 'compare' })).toEqual({
      name: 'Compare Reel Started',
      properties: { surface: 'compare' },
    });
  });

  it('drops anything extra a caller hands over', () => {
    const comparison = {
      surface: 'reel',
      source: 'new',
      against: 'climber',
      mode: 'split',
      moves: 1,
      climb: 'Proud Mary',
      name: '@samclimbs',
    } as const;
    const { properties } = compareOpened(comparison);
    expect(properties).not.toHaveProperty('climb');
    expect(properties).not.toHaveProperty('name');
  });

  it('stays out of the events www shares', () => {
    const shared: string[] = Object.values(SHARED_EVENTS);
    expect(Object.values(COMPARE_EVENTS).filter((name) => shared.includes(name))).toEqual([]);
  });
});
