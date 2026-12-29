// How far the check of endings is within a video, on the card alone.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ScanNow } from '../../../attempts/scan-run';
import { fakeApp } from './fake-app';
import { followScan } from '../follow-scan';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function fakeScan() {
  const listeners = { scan: new Set<() => void>(), card: new Set<() => void>() };
  const state = { now: null as ScanNow | null, isOnCard: true };
  const add = (to: Set<() => void>) => (listener: () => void) => {
    to.add(listener);
    return () => void to.delete(listener);
  };
  const follow = followScan({
    scan: { now: () => state.now, subscribe: add(listeners.scan) },
    card: { isOnCard: () => state.isOnCard, onCardChange: add(listeners.card) },
  });
  return {
    follow,
    listening: () => listeners.scan.size + listeners.card.size,
    say(checked: number | null, total = 10) {
      state.now = checked === null ? null : { checked, total };
      listeners.scan.forEach((listener) => listener());
    },
    putOnCard(isOnCard: boolean) {
      state.isOnCard = isOnCard;
      listeners.card.forEach((listener) => listener());
    },
  };
}

it('moves within a long video, never as far as the next one, and never back', () => {
  const { follow, say } = fakeScan();
  follow.subscribe(() => {});
  say(0);
  expect(follow.fraction()).toBe(0);
  vi.advanceTimersByTime(10_000);
  expect(follow.fraction()).toBeCloseTo(0.05);
  vi.advanceTimersByTime(30_000);
  expect(follow.fraction()).toBeCloseTo(0.09);
  // This one took 40 seconds, so the next is taken to do so as well.
  say(1);
  expect(follow.fraction()).toBeCloseTo(0.1);
  vi.advanceTimersByTime(20_000);
  expect(follow.fraction()).toBeCloseTo(0.15);
});

it('ticks once a second, only while a check is on the card', () => {
  const { follow, say, putOnCard, listening } = fakeScan();
  const heard = vi.fn();
  const leave = follow.subscribe(heard);
  expect(vi.getTimerCount()).toBe(0);
  say(3);
  heard.mockClear();
  vi.advanceTimersByTime(5000);
  expect(heard).toHaveBeenCalledTimes(5);
  putOnCard(false);
  expect(vi.getTimerCount()).toBe(0);
  putOnCard(true);
  expect(vi.getTimerCount()).toBe(1);
  say(null);
  expect(vi.getTimerCount()).toBe(0);
  say(4);
  leave();
  expect([vi.getTimerCount(), listening()]).toEqual([0, 0]);
});

it('counts a check that goes on from where it was, and hears each start once', () => {
  const { follow, say } = fakeScan();
  const started = vi.fn();
  follow.onStarted(started);
  follow.subscribe(() => {});
  say(0);
  vi.advanceTimersByTime(20_000);
  say(5);
  say(null);
  vi.advanceTimersByTime(600_000);
  say(5);
  expect(started).toHaveBeenCalledTimes(2);
  expect(follow.fraction()).toBe(0.5);
  vi.advanceTimersByTime(10_000);
  expect(follow.fraction()).toBeCloseTo(0.55);
});

it('moves the card while the row stands still', async () => {
  const { follow, say } = fakeScan();
  const app = await fakeApp({
    scan: { fraction: follow.fraction, asked: follow.onStarted, changes: [follow.subscribe] },
  });
  say(0, 4);
  await app.scans('s', 0);
  expect(app.begins()).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  const before = app.card()?.fraction ?? 0;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(app.card()?.fraction).toBeGreaterThan(before + 0.1);
  expect(app.card()?.subtitle).toBe('count 0 10');
  // A video that hangs: the card comes to a stop below the next one, and the sign of life with it.
  await vi.advanceTimersByTimeAsync(300_000);
  expect(app.card()?.fraction).toBeCloseTo(0.225);
  app.native.update.mockClear();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(app.native.update).not.toHaveBeenCalled();
});
