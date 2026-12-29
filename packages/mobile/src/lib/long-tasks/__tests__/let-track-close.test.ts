import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { letTrackClose, TRACK_CLOSES_MS } from '../let-track-close';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const waitFor = (signal: AbortSignal) => {
  const over = vi.fn();
  void letTrackClose(signal).then(over);
  return over;
};

it('waits long enough to see the end', async () => {
  const over = waitFor(new AbortController().signal);
  await vi.advanceTimersByTimeAsync(TRACK_CLOSES_MS - 1);
  expect(over).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(over).toHaveBeenCalledOnce();
});

it('is over at once when they stop it, and leaves no timer', async () => {
  const stopping = new AbortController();
  const over = waitFor(stopping.signal);
  stopping.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect([over.mock.calls.length, vi.getTimerCount()]).toEqual([1, 0]);
});
