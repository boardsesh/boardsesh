// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ImportJob } from '../../../lib/attempts/import-job-state';
import { longestHoldMs, useArrival } from '../use-arrival';

const picking = (total: number) => ({ phase: 'choosing', total, slots: [] }) as unknown as ImportJob;
const start: Parameters<typeof useArrival>[0] = {
  job: null,
  count: 0,
  isOpening: true,
  isLoaded: false,
  hasError: false,
  isMatching: false,
};
function visit() {
  const { result, rerender } = renderHook((now: typeof start) => useArrival(now), { initialProps: start });
  let now = start;
  const seen: unknown[] = [result.current.moment];
  const next = (patch: Partial<typeof start>) => {
    now = { ...now, ...patch };
    rerender(now);
    seen.push(result.current.moment);
  };
  return { result, next, seen };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('goes from the picker to the list once, and never says there are no videos in between', () => {
  const { result, next, seen } = visit();
  next({ isLoaded: true, job: picking(0) });
  next({ job: picking(8) });
  next({ job: null });
  next({ count: 8, isMatching: true });
  next({ isOpening: false });
  next({ isMatching: false });
  expect(seen).toEqual([
    { step: 'starting' },
    { step: 'opening' },
    { step: 'getting', count: 8 },
    { step: 'getting', count: 8 },
    { step: 'getting', count: 8 },
    { step: 'matching', count: 8 },
    null,
  ]);
  expect(result.current.isReading).toBe(false);
});

it('stays up when more videos make it read the logbook again', () => {
  const { result, next } = visit();
  next({ count: 2, isOpening: false, isLoaded: true });
  expect(result.current.moment).toBeNull();
  next({ count: 3, isMatching: true });
  expect(result.current).toEqual({ moment: null, isReading: false });
});

it('shows the videos after two seconds, without a word about what they are', () => {
  const { result, next } = visit();
  next({ count: 2, isOpening: false, isLoaded: true, isMatching: true });
  act(() => vi.advanceTimersByTime(longestHoldMs - 1));
  expect(result.current.moment).toEqual({ step: 'matching', count: 2 });
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toEqual({ moment: null, isReading: true });
  next({ isMatching: false });
  expect(result.current).toEqual({ moment: null, isReading: false });
});

it('starts over once the list is empty, without the number of the last time', () => {
  const { result, next } = visit();
  next({ job: picking(8) });
  next({ job: null, count: 8, isOpening: false, isLoaded: true });
  next({ count: 0 });
  next({ isOpening: true });
  expect(result.current.moment).toEqual({ step: 'starting' });
});
