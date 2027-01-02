import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ os: 'ios', isPad: false, width: 393, height: 852 }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
    get isPad() {
      return phone.isPad;
    },
  },
  Dimensions: { get: () => ({ width: phone.width, height: phone.height }) },
}));

import {
  REQUEST_MS,
  boardPickerRouteOptions,
  cancelHalfPicker,
  pickerSheetOf,
  rememberPickerSheet,
  requestHalfPicker,
} from '../board-picker-sheet';

const IPHONE = { os: 'ios', isPad: false, width: 393, height: 852 };
const GLASS = { background: 'transparent' };
const MODAL = { presentation: 'modal', headerShown: false };
const HALF = { presentation: 'formSheet', sheetAllowedDetents: [0.57, 1], sheetInitialDetentIndex: 0 };

const draw = (key: string | undefined) => boardPickerRouteOptions({ route: { key } });
const closers = new Map<string, () => void>();
/** A picker that comes up: drawn, mounted, and drawn again. */
const comeUp = (key: string) => {
  const before = draw(key);
  closers.set(key, rememberPickerSheet(key, pickerSheetOf(key)));
  expect(draw(key)).toEqual(before);
  return before;
};
const close = (key: string) => {
  closers.get(key)?.();
  closers.delete(key);
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, IPHONE);
});
afterEach(() => {
  cancelHalfPicker();
  [...closers.keys()].forEach(close);
  vi.useRealTimers();
});

describe('the half-height sheet', () => {
  it('is the picker that was asked for, and no other', () => {
    expect(requestHalfPicker(GLASS)).toBe(true);
    expect(comeUp('boards-1')).toMatchObject(HALF);
    cancelHalfPicker();
    expect(comeUp('boards-2')).toEqual(MODAL);
  });

  it('stays what it came up as while it is open', () => {
    requestHalfPicker(GLASS);
    comeUp('boards-1');
    cancelHalfPicker();
    vi.advanceTimersByTime(REQUEST_MS * 10);
    expect(draw('boards-1')).toMatchObject(HALF);
    // And a modal that was open stays a modal when the next one is asked for.
    comeUp('boards-2');
    requestHalfPicker(GLASS);
    expect(draw('boards-2')).toEqual(MODAL);
  });

  it('lets the glass through, and is opaque where there is none', () => {
    requestHalfPicker(GLASS);
    expect(comeUp('boards-1').contentStyle).toEqual({ backgroundColor: 'transparent' });
    cancelHalfPicker();
    requestHalfPicker({ background: '#fff' });
    expect(comeUp('boards-2').contentStyle).toEqual({ backgroundColor: '#fff' });
  });

  it('forgets a picker once it is closed, as the router can give its key to the next one', () => {
    requestHalfPicker(GLASS);
    comeUp('boards-1');
    cancelHalfPicker();
    close('boards-1');
    expect(comeUp('boards-1')).toEqual(MODAL);
  });

  it('is never for a route without a key', () => {
    requestHalfPicker(GLASS);
    expect(draw(undefined)).toEqual(MODAL);
  });
});

describe('a push that never leads to a picker', () => {
  it('is forgotten after a second, so the next way in gets the modal', () => {
    requestHalfPicker(GLASS);
    vi.advanceTimersByTime(REQUEST_MS);
    expect(comeUp('boards-1')).toEqual(MODAL);
  });

  it('is forgotten at once when it is taken back', () => {
    requestHalfPicker(GLASS);
    cancelHalfPicker();
    expect(comeUp('boards-1')).toEqual(MODAL);
  });

  it('can be asked for again after that, and not before', () => {
    expect(requestHalfPicker(GLASS)).toBe(true);
    expect(requestHalfPicker(GLASS)).toBe(false);
    vi.advanceTimersByTime(REQUEST_MS);
    expect(requestHalfPicker(GLASS)).toBe(true);
    // The first one's timer doesn't cut the second one short.
    vi.advanceTimersByTime(REQUEST_MS - 1);
    expect(comeUp('boards-1')).toMatchObject(HALF);
  });
});

it.each([
  ['Android', { os: 'android' }],
  ['the browser', { os: 'web' }],
  ['an iPad', { isPad: true, width: 1024, height: 1366 }],
  ['an open iPhone Duo', { width: 760, height: 1000 }],
])('opens as the modal on %s, and once for two taps', (_where, device) => {
  Object.assign(phone, device);
  expect(requestHalfPicker(GLASS)).toBe(true);
  expect(requestHalfPicker(GLASS)).toBe(false);
  expect(comeUp('boards-1')).toEqual(MODAL);
});

it('opens half way in a narrow split on an iPad', () => {
  Object.assign(phone, { isPad: true, width: 375, height: 1024 });
  requestHalfPicker(GLASS);
  expect(comeUp('boards-1')).toMatchObject(HALF);
});
