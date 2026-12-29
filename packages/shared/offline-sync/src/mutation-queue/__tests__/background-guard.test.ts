import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureHoldMark,
  hasHoldExpired,
  isBackgrounded,
  isOutsideHold,
  onTeardown,
  resetBackgroundGuardForTests,
  setBackgrounded,
  setBackgroundHold,
  shouldYield,
  wasHeldInBackground,
} from '../background-guard';
import { drainMutationQueue, setSigningOut } from '../drainer';
import type { OfflineDatabase, QueryInvalidator } from '../../database';

const HELD = 'kilter:1:5';
const OTHER = 'tension:11:8';

beforeEach(resetBackgroundGuardForTests);
afterEach(resetBackgroundGuardForTests);

describe('shouldYield', () => {
  it('is the plain background flag while nothing holds', () => {
    expect([shouldYield(), shouldYield(HELD)]).toEqual([false, false]);
    setBackgrounded(true);
    expect([shouldYield(), shouldYield(HELD)]).toEqual([true, true]);
    expect(isOutsideHold(HELD)).toBe(false);
  });

  it('lets the cycle and the held board run, and stops the others', () => {
    setBackgroundHold(new Set([HELD]));
    expect(shouldYield(OTHER)).toBe(false);
    setBackgrounded(true);

    expect([shouldYield(), shouldYield(HELD), shouldYield(OTHER)]).toEqual([false, false, true]);
    expect([isOutsideHold(HELD), isOutsideHold(OTHER)]).toEqual([false, true]);
    expect(isBackgrounded()).toBe(true);
  });

  it('reads an empty set as no hold, and copies the set it is given', () => {
    setBackgrounded(true);
    setBackgroundHold(new Set());
    expect(shouldYield()).toBe(true);

    const scopeKeys = new Set([HELD]);
    setBackgroundHold(scopeKeys);
    scopeKeys.add(OTHER);
    expect(shouldYield(OTHER)).toBe(true);
  });
});

describe('teardown notices', () => {
  it('fires on release and on narrowing in the background, after the guards read "stop"', () => {
    setBackgroundHold(new Set([HELD, OTHER]));
    setBackgrounded(true);
    const seen: boolean[][] = [];
    onTeardown(() => seen.push([shouldYield(), shouldYield(HELD), shouldYield(OTHER)]));

    setBackgroundHold(new Set([HELD]));
    setBackgroundHold(null);

    expect(seen).toEqual([
      [false, false, true],
      [true, true, true],
    ]);
  });

  it('stays quiet when nothing lost its hold, or the app is in front', () => {
    const listener = vi.fn();
    onTeardown(listener);
    setBackgroundHold(new Set([HELD]));
    setBackgroundHold(null);
    setBackgroundHold(new Set([HELD]));
    setBackgrounded(true);
    listener.mockClear();

    setBackgroundHold(new Set([HELD]));
    setBackgroundHold(new Set([HELD, OTHER]));
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('sign-out', () => {
  afterEach(() => setSigningOut(false));

  it('ends a hold nobody released', () => {
    setBackgroundHold(new Set([HELD]));
    const listener = vi.fn();
    onTeardown(listener);

    setSigningOut(true);
    expect(listener).toHaveBeenCalledOnce();

    setSigningOut(false);
    setBackgrounded(true);
    expect([shouldYield(), shouldYield(HELD)]).toEqual([true, true]);
  });

  it('ends it in the background with one notice, after the guards read "stop"', () => {
    setBackgroundHold(new Set([HELD]));
    setBackgrounded(true);
    const seen: boolean[] = [];
    onTeardown(() => seen.push(shouldYield(HELD)));

    setSigningOut(true);

    expect(seen).toEqual([true]);
  });
});

describe('hold marks', () => {
  it('remembers an expiry after the app returns, but not across cycles', () => {
    const cycle = captureHoldMark();
    setBackgroundHold(new Set([HELD]));
    setBackgrounded(true);
    expect([wasHeldInBackground(cycle, HELD), hasHoldExpired(cycle, HELD)]).toEqual([true, false]);

    setBackgroundHold(null);
    setBackgrounded(false);
    expect([wasHeldInBackground(cycle, HELD), hasHoldExpired(cycle, HELD)]).toEqual([true, true]);
    expect([wasHeldInBackground(cycle, OTHER), hasHoldExpired(cycle, OTHER)]).toEqual([false, false]);

    const nextCycle = captureHoldMark();
    expect([wasHeldInBackground(nextCycle, HELD), hasHoldExpired(nextCycle, HELD)]).toEqual([false, false]);
  });

  it('does not count a hold released in front of the climber as expired', () => {
    const cycle = captureHoldMark();
    setBackgroundHold(new Set([HELD]));
    setBackgrounded(true);
    setBackgrounded(false);
    setBackgroundHold(null);
    setBackgrounded(true);

    expect(wasHeldInBackground(cycle, HELD)).toBe(true);
    expect(hasHoldExpired(cycle, HELD)).toBe(false);
  });
});

it('keeps the outbox drainer paused under a hold', async () => {
  setBackgroundHold(new Set([HELD]));
  setBackgrounded(true);
  const getAllAsync = vi.fn(async () => []);
  const getFirstAsync = vi.fn(async () => null);
  const isOnline = vi.fn(() => true);
  const graphqlFetch = vi.fn();

  await drainMutationQueue(
    { getAllAsync, getFirstAsync } as unknown as OfflineDatabase,
    { invalidateQueries: vi.fn() } as QueryInvalidator,
    graphqlFetch,
    { isOnline, getSignedInUserId: async () => 'user-1' },
  );

  expect(isOnline).not.toHaveBeenCalled();
  expect(getAllAsync).not.toHaveBeenCalled();
  expect(graphqlFetch).not.toHaveBeenCalled();
});
