import { DEFAULT_CLIMB_FILTER_STATE } from '@boardsesh/climb-filters';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getClimbSearchIntentVersion,
  resetClimbSearchIntentForTests,
  setClimbSearchIntent,
  subscribeToClimbSearchIntent,
  takeClimbSearchIntent,
  type ClimbSearchIntent,
} from '../climb-search-intent';

const INTENT: ClimbSearchIntent = {
  boardType: 'moonboard',
  layoutId: 2,
  filters: { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 20, maxGrade: 20, hideCompleted: true },
  boardFilters: { onlyBenchmarks: true },
};
const MOON = { boardName: 'moonboard', layoutId: 2 };

afterEach(() => {
  resetClimbSearchIntentForTests();
});

describe('climb search intent', () => {
  it('is taken once, by the board it names', () => {
    setClimbSearchIntent(INTENT, 1_000);
    expect(takeClimbSearchIntent({ boardName: 'kilter', layoutId: 1 }, 1_000)).toBeNull();
    expect(takeClimbSearchIntent(MOON, 1_000)).toEqual(INTENT);
    expect(takeClimbSearchIntent(MOON, 1_000)).toBeNull();
  });

  it('expires after a minute', () => {
    setClimbSearchIntent(INTENT, 1_000);
    expect(takeClimbSearchIntent(MOON, 61_000)).toBeNull();
  });

  it('tells a mounted Climbs tab a new one arrived', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToClimbSearchIntent(listener);
    const before = getClimbSearchIntentVersion();
    setClimbSearchIntent(INTENT);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getClimbSearchIntentVersion()).toBe(before + 1);
    unsubscribe();
  });
});
