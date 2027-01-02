// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GestureResponderEvent } from 'react-native';

vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove: () => undefined }) } }));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));

import type { Arrival } from '../../../lib/gym-arrival/arrival-store';
import { homeTouchHandlers } from '../../home/home-touch';
import { useShownArrival } from '../use-shown-arrival';
import { ASK, SWITCH } from './arrival-card-fixture';

const press = () => act(() => homeTouchHandlers.onTouchStart());
const letGo = () =>
  act(() => homeTouchHandlers.onTouchEnd({ nativeEvent: { touches: [] } } as unknown as GestureResponderEvent));

type Props = { due: Arrival | null; userId?: string | null };
const show = (due: Arrival | null, mayMove?: () => boolean) =>
  renderHook((props: Props) => useShownArrival(props.userId === undefined ? 'me' : props.userId, props.due, mayMove), {
    initialProps: { due } as Props,
  });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  letGo();
  cleanup();
  vi.useRealTimers();
});

it('comes, and goes, only once the finger is off the screen', () => {
  const { result, rerender } = show(null);
  press();
  rerender({ due: SWITCH });
  expect(result.current.arrival).toBeNull();
  letGo();
  expect(result.current.arrival).toBe(SWITCH);
  press();
  rerender({ due: null });
  expect(result.current.arrival).toBe(SWITCH);
  letGo();
  expect(result.current.arrival).toBeNull();
});

it('keeps up with the same card under a finger, and waits with other boards', () => {
  const { result, rerender } = show({ ...SWITCH, settled: false });
  press();
  rerender({ due: SWITCH });
  expect(result.current.arrival).toBe(SWITCH);
  rerender({ due: ASK });
  expect(result.current.arrival).not.toBe(ASK);
  letGo();
  expect(result.current.arrival).toBe(ASK);
});

it('waits for a list to be back at its top, and looks again by itself', () => {
  let isAtTop = false;
  const { result } = show(SWITCH, () => isAtTop);
  act(() => void vi.advanceTimersByTime(2_000));
  expect(result.current.arrival).toBeNull();
  isAtTop = true;
  act(() => void vi.advanceTimersByTime(500));
  expect(result.current.arrival).toBe(SWITCH);
});

it('goes at once by its own button, wherever the list is', () => {
  let isAtTop = true;
  const { result, rerender } = show(SWITCH, () => isAtTop);
  isAtTop = false;
  act(() => result.current.takeDown());
  rerender({ due: null });
  expect(result.current.arrival).toBeNull();
});

it.each([['somebody-else'], [null]])(
  'goes at once for another account (%s), finger down and list scrolled',
  (userId) => {
    let isAtTop = true;
    const { result, rerender } = show(SWITCH, () => isAtTop);
    isAtTop = false;
    press();
    rerender({ due: null, userId });
    expect(result.current.arrival).toBeNull();
    // Nor is it back with the first one.
    rerender({ due: null });
    expect(result.current.arrival).toBeNull();
  },
);
