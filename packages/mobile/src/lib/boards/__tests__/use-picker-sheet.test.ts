// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const setOptions = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ key: 'boards-1' }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', isPad: false },
  Dimensions: { get: () => ({ width: 393, height: 852 }) },
}));
const navigation = vi.hoisted(() => ({ setOptions }));
vi.mock('expo-router', () => ({ useRoute: () => route, useNavigation: () => navigation }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: { background: 'ground' } }) }));

import { boardPickerRouteOptions, cancelHalfPicker, pickerSheetOf, requestHalfPicker } from '../board-picker-sheet';
import { usePickerSheet } from '../use-picker-sheet';

const HELD = {
  sheetAllowedDetents: [1],
  sheetGrabberVisible: false,
  contentStyle: { backgroundColor: 'ground' },
};
const FREE = {
  sheetAllowedDetents: [0.57, 1],
  sheetGrabberVisible: true,
  contentStyle: { backgroundColor: 'transparent' },
};

/** The picker as it comes up, and a way to put one of its screens on top. */
function open(isHalf: boolean) {
  if (isHalf) {
    requestHalfPicker({ background: 'transparent' });
  }
  boardPickerRouteOptions({ route });
  const { result, unmount } = renderHook(() => usePickerSheet());
  return { focus: (name: string) => result.current?.({ route: { name } }).focus(), unmount, listeners: result.current };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  cancelHalfPicker();
});

it.each(['create', 'edit', 'spray/holds', 'spray/new', 'add/new-gym', 'gyms', 'a-screen-nobody-listed'])(
  'keeps the sheet at full height under %s, and lets it move again on the picker',
  (name) => {
    const { focus } = open(true);
    focus('index');
    expect(setOptions).not.toHaveBeenCalled();
    focus(name);
    expect(setOptions.mock.calls).toEqual([[HELD]]);
    focus('index');
    expect(setOptions.mock.calls).toEqual([[HELD], [FREE]]);
  },
);

it.each(['manage', 'gym/[gym]', 'add/friend'])('leaves the sheet at the height it has for %s', (name) => {
  const { focus } = open(true);
  focus('index');
  focus(name);
  expect(setOptions).not.toHaveBeenCalled();
});

it('does not take the sheet down between two steps of adding a board', () => {
  const { focus } = open(true);
  ['add/index', 'add/gym', 'add/friend', 'users/search', 'add/scan'].forEach(focus);
  expect(setOptions.mock.calls).toEqual([[HELD]]);
});

it('has nothing to hold in the modal', () => {
  expect(open(false).listeners).toBeUndefined();
});

it('forgets what the picker came up as once it is closed', () => {
  const { unmount } = open(true);
  expect(pickerSheetOf('boards-1')).not.toBeNull();
  unmount();
  expect(pickerSheetOf('boards-1')).toBeNull();
});
