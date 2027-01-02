// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ isEnabled: true }));
vi.mock('../gym-arrival-flags', () => ({ useGymArrivalEnabled: () => flags.isEnabled }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage');
  },
}));

import type { ArrivalDecision } from '../arrival-decision';
import { placeOfBoard } from '../arrival-place';
import { clearArrival, openArrivalsFor, publishArrival, resetArrivalStoreForTests } from '../arrival-store';
import { VISIT_MAX_GAP_MS } from '../arrival-visit';
import { useVisitedGym } from '../use-visited-gym';
import { GYM_A, GYM_B, NO_GYM, testBoard } from './arrival-test-boards';

/** The app heard their own board, so there is nothing to switch to, and they are at its gym. */
const staysAt = (gym: typeof GYM_A | typeof NO_GYM): ArrivalDecision => ({
  outcome: 'none',
  reason: 'active_board_heard',
  place: placeOfBoard(testBoard('a1', gym)),
});
const arriveAt = (gym: typeof GYM_A | typeof NO_GYM) =>
  publishArrival(staysAt(gym), { userId: 'me', detectedAt: Date.now(), settled: true });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  flags.isEnabled = true;
  resetArrivalStoreForTests(null);
  openArrivalsFor('me');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('follows the climber from gym to gym', () => {
  const { result } = renderHook(() => useVisitedGym('me'));
  expect(result.current).toBeNull();
  act(() => arriveAt(GYM_A));
  expect(result.current).toBe(GYM_A.gymUuid);
  act(() => arriveAt(GYM_B));
  expect(result.current).toBe(GYM_B.gymUuid);
});

it('lets go by itself 4 hours after the gym was last detected', () => {
  arriveAt(GYM_A);
  const { result } = renderHook(() => useVisitedGym('me'));
  act(() => void vi.advanceTimersByTime(VISIT_MAX_GAP_MS - 1));
  expect(result.current).toBe(GYM_A.gymUuid);
  act(() => void vi.advanceTimersByTime(1));
  expect(result.current).toBeNull();
});

it('is no gym for another account, a wall at no gym, or once they signed out', () => {
  arriveAt(GYM_A);
  expect(renderHook(() => useVisitedGym('someone-else')).result.current).toBeNull();
  expect(renderHook(() => useVisitedGym(null)).result.current).toBeNull();
  const { result } = renderHook(() => useVisitedGym('me'));
  act(() => clearArrival());
  expect(result.current).toBeNull();
  openArrivalsFor('me');
  act(() => arriveAt(NO_GYM));
  expect(result.current).toBeNull();
});

it('is no gym with gym arrival switched off', () => {
  arriveAt(GYM_A);
  flags.isEnabled = false;
  expect(renderHook(() => useVisitedGym('me')).result.current).toBeNull();
});
