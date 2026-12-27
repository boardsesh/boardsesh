import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeFinishMemory, watchFinishMemory } from '../finish-memory';

const mib = 1024 * 1024;
const sample = (current: number, lifetime?: number) => ({
  currentBytes: current * mib,
  lifetimePeakBytes: lifetime === undefined ? undefined : lifetime * mib,
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('records a temporary spike during the run and a higher new process peak between samples', () => {
  const read = vi
    .fn()
    .mockReturnValueOnce(sample(80, 95))
    .mockReturnValueOnce(sample(110, 110))
    .mockReturnValueOnce(sample(92, 121))
    .mockReturnValueOnce(sample(84, 121));
  const run = watchFinishMemory(new AbortController().signal, read);
  vi.advanceTimersByTime(501);
  const result = run?.finish();
  expect(result).toEqual({
    startBytes: 80 * mib,
    highestSampleBytes: 110 * mib,
    endBytes: 84 * mib,
    readings: 4,
    peakBytes: 121 * mib,
  });
  expect(describeFinishMemory(result)).toBe(
    'App memory (MiB) · start 80.0 · highest of 4 samples 110.0 · end 84.0 · new process peak 121.0',
  );
  vi.advanceTimersByTime(500);
  expect(read).toHaveBeenCalledTimes(4);
});

it('keeps the reverse run independent even if a previous run saw a much higher peak', () => {
  const signal = new AbortController().signal;
  const read = vi
    .fn()
    .mockReturnValueOnce(sample(80, 90))
    .mockReturnValueOnce(sample(99, 150))
    .mockReturnValueOnce(sample(92, 150))
    .mockReturnValueOnce(sample(96, 150));
  expect(watchFinishMemory(signal, read)?.finish()?.peakBytes).toBe(150 * mib);
  const rerun = watchFinishMemory(signal, read)?.finish();
  expect(rerun).toEqual({ startBytes: 92 * mib, endBytes: 96 * mib, highestSampleBytes: 96 * mib, readings: 2 });
  expect(describeFinishMemory(rerun)).not.toContain('peak');
});

it('stops sampling immediately on abort even if a Photos operation is still pending', () => {
  const stop = new AbortController();
  const read = vi.fn(() => sample(112));
  const run = watchFinishMemory(stop.signal, read);
  vi.advanceTimersByTime(251);
  stop.abort();
  vi.advanceTimersByTime(1000);
  expect(run?.finish()).toBeUndefined();
  expect(watchFinishMemory(stop.signal, read)).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('skips failed samples and refuses to invent a missing starting or ending footprint', () => {
  const signal = new AbortController().signal;
  const failed = () => {
    throw new Error('unavailable');
  };
  for (const read of [failed, () => null, () => sample(0), () => sample(NaN)]) {
    expect(watchFinishMemory(signal, read)).toBeUndefined();
  }
  const read = vi.fn().mockReturnValueOnce(sample(30)).mockImplementationOnce(failed).mockReturnValueOnce(sample(31));
  const run = watchFinishMemory(signal, read);
  vi.advanceTimersByTime(250);
  expect(run?.finish()).toEqual({
    startBytes: 30 * mib,
    endBytes: 31 * mib,
    highestSampleBytes: 31 * mib,
    readings: 2,
  });
  expect(
    watchFinishMemory(signal, vi.fn().mockReturnValueOnce(sample(30)).mockImplementation(failed))?.finish(),
  ).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it('omits unreliable lifetime peaks and malformed memory totals from the copied text', () => {
  for (const [first, last] of [
    [NaN, 120],
    [0, 120],
    [90, 95],
    [90, Infinity],
    [100, 99],
  ]) {
    const read = vi.fn().mockReturnValueOnce(sample(80, first)).mockReturnValueOnce(sample(98, last));
    expect(watchFinishMemory(new AbortController().signal, read)?.finish()?.peakBytes).toBeUndefined();
  }
  const totals = { startBytes: 10, endBytes: 12, highestSampleBytes: 14, readings: 4 };
  expect(describeFinishMemory({ ...totals, peakBytes: 11 })).not.toContain('peak');
  expect(describeFinishMemory({ ...totals, readings: 1 })).toBeUndefined();
  expect(describeFinishMemory({ ...totals, endBytes: 15 })).toBeUndefined();
  expect(describeFinishMemory({ ...totals, startBytes: Infinity })).toBeUndefined();
});
