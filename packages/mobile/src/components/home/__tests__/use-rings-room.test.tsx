// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { GestureResponderEvent } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

const appState = vi.hoisted(() => new Set<(next: string) => void>());
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: (next: string) => void) => {
      appState.add(listener);
      return { remove: () => appState.delete(listener) };
    },
  },
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));

import { homeTouchHandlers, TOUCH_LOST_AFTER_MS } from '../home-touch';
import { useRingsRoom } from '../use-rings-room';

const lift = (touches: number) =>
  act(() =>
    homeTouchHandlers.onTouchEnd({ nativeEvent: { touches: Array(touches) } } as unknown as GestureResponderEvent),
  );
const room = (hasRow: boolean) => renderHook((has: boolean) => useRingsRoom(has), { initialProps: hasRow });

afterEach(() => {
  lift(0);
  vi.useRealTimers();
});

describe('the room of the crew rings', () => {
  it('is there from the first frame or not at all, so Climb never goes down', () => {
    expect(room(true).result.current).toBe(true);
    const { result, rerender } = room(false);
    rerender(true);
    expect(result.current).toBe(false);
  });

  it('closes up when there is nobody, and stays closed for the visit', () => {
    const { result, rerender } = room(true);
    rerender(false);
    expect(result.current).toBe(false);
    rerender(true);
    expect(result.current).toBe(false);
  });

  it('stays while a finger is on Home, until the last one is off', () => {
    const { result, rerender } = room(true);
    act(homeTouchHandlers.onTouchStart);
    rerender(false);
    expect(result.current).toBe(true);
    lift(1);
    expect(result.current).toBe(true);
    lift(0);
    expect(result.current).toBe(false);
  });

  it.each([
    ['some time', () => vi.advanceTimersByTime(TOUCH_LOST_AFTER_MS)],
    ['the app is left', () => appState.forEach((listener) => listener('inactive'))],
  ])('does not wait for ever for a finger whose lift got lost: %s', (_when, passes) => {
    vi.useFakeTimers();
    const { result, rerender } = room(true);
    act(homeTouchHandlers.onTouchStart);
    rerender(false);
    expect(result.current).toBe(true);
    act(() => passes());
    expect(result.current).toBe(false);
  });
});
