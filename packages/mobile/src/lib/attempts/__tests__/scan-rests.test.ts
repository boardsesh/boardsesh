import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isPhoneNeeded, LONGEST_REST_MS, whileScanRests } from '../scan-rests';

const never = () => new Promise<never>(() => {});
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  // Ends the rest of work that never answered, so the next test starts free.
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

it('lets the check go on after a Cancel, also when the phone never answers it', () => {
  const stopping = new AbortController();
  void whileScanRests(never, stopping.signal);
  expect(isPhoneNeeded()).toBe(true);
  stopping.abort();
  expect(isPhoneNeeded()).toBe(false);
});

it('does not rest for work that was cancelled before it began', () => {
  void whileScanRests(never, AbortSignal.abort());
  expect(isPhoneNeeded()).toBe(false);
});

it('lets the check go on after the longest rest', () => {
  void whileScanRests(never);
  vi.advanceTimersByTime(LONGEST_REST_MS - 1);
  expect(isPhoneNeeded()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(isPhoneNeeded()).toBe(false);
});

it('still gives what the work made after a Cancel, so its caller can clean up', async () => {
  const stopping = new AbortController();
  const work = Promise.withResolvers<string>();
  const made = whileScanRests(() => work.promise, stopping.signal);
  stopping.abort();
  work.resolve('file');
  await expect(made).resolves.toBe('file');
});

it('rests for other work that goes on, and leaves no timer behind', async () => {
  const work = Promise.withResolvers<void>();
  const other = Promise.withResolvers<void>();
  const rests = [whileScanRests(() => work.promise), whileScanRests(() => other.promise)];
  work.resolve();
  await rests[0];
  expect(isPhoneNeeded()).toBe(true);
  other.resolve();
  await rests[1];
  expect([isPhoneNeeded(), vi.getTimerCount()]).toEqual([false, 0]);
});
