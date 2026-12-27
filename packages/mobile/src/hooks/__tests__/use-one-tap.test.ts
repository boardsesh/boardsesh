// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useOneTap } from '../use-one-tap';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const both = () => {
  const run = vi.fn();
  const { result } = renderHook(() => useOneTap(run));
  return { run, ...result.current };
};

it.each(['finger first', 'screen reader first'])('runs once when both report the same tap, %s', (order) => {
  const { run, onTap, onAccessibilityTap } = both();
  const [first, second] = order === 'finger first' ? [onTap, onAccessibilityTap] : [onAccessibilityTap, onTap];
  first();
  vi.advanceTimersByTime(20);
  second();
  expect(run).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(500);
  second();
  expect(run).toHaveBeenCalledTimes(2);
});

it('runs for every tap of one kind, however fast', () => {
  const { run, onTap } = both();
  onTap();
  onTap();
  expect(run).toHaveBeenCalledTimes(2);
});
