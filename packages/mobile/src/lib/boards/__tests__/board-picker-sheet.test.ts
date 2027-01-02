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

import { REQUEST_MS, boardPickerRouteOptions, cancelHalfPicker, requestHalfPicker } from '../board-picker-sheet';

const IPHONE = { os: 'ios', isPad: false, width: 393, height: 852 };
const GLASS = { background: 'transparent' };
const MODAL = { presentation: 'modal', headerShown: false };
const HALF = { presentation: 'formSheet', sheetAllowedDetents: [0.57, 1], sheetInitialDetentIndex: 0 };

/** The root stack as it looks to a screen being drawn: `open` is what was there before. */
let open: { routes: { key: string }[] } = { routes: [] };
const draw = (key: string | undefined) =>
  boardPickerRouteOptions({ route: { key }, navigation: { getState: () => open } });
const show = (...keys: string[]) => {
  open = { routes: keys.map((key) => ({ key })) };
};
/** A picker that comes up: drawn on the state before it, then on its own. */
const comeUp = (key: string) => {
  const before = draw(key);
  show('tabs', key);
  expect(draw(key)).toEqual(before);
  return before;
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, IPHONE);
  show('tabs');
});
afterEach(() => {
  cancelHalfPicker();
  vi.useRealTimers();
});

describe('the half-height sheet', () => {
  it('is the picker that was asked for, and no other', () => {
    expect(requestHalfPicker(GLASS)).toBe(true);
    expect(comeUp('boards-1')).toMatchObject(HALF);
    cancelHalfPicker();
    show('tabs');
    expect(comeUp('boards-2')).toEqual(MODAL);
  });

  it('stays what it came up as while it is open', () => {
    requestHalfPicker(GLASS);
    comeUp('boards-1');
    cancelHalfPicker();
    vi.advanceTimersByTime(REQUEST_MS * 10);
    expect(draw('boards-1')).toMatchObject(HALF);
    // And a modal that was open stays a modal when the next one is asked for.
    show('tabs');
    comeUp('boards-2');
    requestHalfPicker(GLASS);
    expect(draw('boards-2')).toEqual(MODAL);
  });

  it('lets the glass through, and is opaque where there is none', () => {
    requestHalfPicker(GLASS);
    expect(comeUp('boards-1').contentStyle).toEqual({ backgroundColor: 'transparent' });
    cancelHalfPicker();
    show('tabs');
    requestHalfPicker({ background: '#fff' });
    expect(comeUp('boards-2').contentStyle).toEqual({ backgroundColor: '#fff' });
  });

  it('forgets a picker once it is closed, as the router can give its key to the next one', () => {
    requestHalfPicker(GLASS);
    comeUp('boards-1');
    cancelHalfPicker();
    show('tabs');
    comeUp('boards-2');
    show('tabs');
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
])('opens as the modal on %s', (_where, device) => {
  Object.assign(phone, device);
  expect(requestHalfPicker(GLASS)).toBe(true);
  expect(comeUp('boards-1')).toEqual(MODAL);
});
