// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const phone = vi.hoisted(() => ({ isFocused: true, hasGlass: true }));
const push = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', isPad: false },
  Dimensions: { get: () => ({ width: 393, height: 852 }) },
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push }), useIsFocused: () => phone.isFocused }));
vi.mock('../../../hooks/use-native-glass', () => ({ useNativeGlass: () => phone.hasGlass }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { background: 'ground' } }) }));

import { boardPickerRouteOptions, cancelHalfPicker } from '../board-picker-sheet';
import { loadedRowBoards } from '../picker-gym-row-params';
import { useOpenHalfPicker } from '../use-open-half-picker';

const ROW = { gymUuid: 'crux', leadUuids: ['kilter', 'moon'] };
const KILTER = { uuid: 'kilter' } as UserBoard;
let pickers = 0;
const nextPicker = () => boardPickerRouteOptions({ route: { key: `boards-${(pickers += 1)}` } });
const mount = () => renderHook(() => useOpenHalfPicker('/(tabs)/home'));

beforeEach(() => {
  phone.isFocused = true;
  phone.hasGlass = true;
});
afterEach(() => {
  cleanup();
  cancelHalfPicker();
  vi.clearAllMocks();
});

it('opens the picker half way, with the gym and the boards to lead with', () => {
  mount().result.current(ROW);
  expect(push.mock.calls).toEqual([
    [{ pathname: '/boards', params: { returnTo: '/(tabs)/home', rowGym: 'crux', rowBoards: 'kilter,moon' } }],
  ]);
  expect(nextPicker()).toMatchObject({ presentation: 'formSheet', contentStyle: { backgroundColor: 'transparent' } });
});

it('gives it an opaque ground without Liquid Glass', () => {
  phone.hasGlass = false;
  mount().result.current(ROW);
  expect(nextPicker().contentStyle).toEqual({ backgroundColor: 'ground' });
});

it('pushes once for two quick taps', () => {
  const { result } = mount();
  expect(result.current(ROW, [KILTER])).toBe(true);
  expect(result.current(ROW, [])).toBe(false);
  expect(push).toHaveBeenCalledOnce();
  // What the one that opened has in hand.
  expect(loadedRowBoards(['kilter', 'moon'])).toEqual([KILTER]);
});

it('pushes nothing for a tap that lands while the picker comes up over it', () => {
  const { result, rerender } = mount();
  result.current(ROW);
  phone.isFocused = false;
  rerender();
  result.current(ROW);
  expect(push).toHaveBeenCalledOnce();
  phone.isFocused = true;
  rerender();
  result.current(ROW);
  expect(push).toHaveBeenCalledTimes(2);
});

it('takes the request back when another screen covers the opener', () => {
  const { result, rerender } = mount();
  result.current(ROW);
  phone.isFocused = false;
  rerender();
  expect(nextPicker().presentation).toBe('modal');
});

it('takes it back when the opener goes', () => {
  const { result, unmount } = mount();
  result.current(ROW);
  unmount();
  expect(nextPicker().presentation).toBe('modal');
});
