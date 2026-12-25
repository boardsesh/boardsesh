// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import {
  noteClimbLaterShelfSeen,
  readClimbLaterShelf,
  resetClimbLaterShelfForTests,
  setClimbLaterShelfHidden,
  useClimbLaterShelfHidden,
} from '../climb-later-shelf-state';

const NOON = new Date(2026, 11, 25, 12).getTime();

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getString: (key: string) => values.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      if (typeof value === 'string') {
        values.set(key, value);
      }
    },
  };
}

describe('the Climb later shelf on this phone', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
    resetClimbLaterShelfForTests(storage);
  });

  afterEach(() => resetClimbLaterShelfForTests(undefined));

  it('remembers each account on its own', () => {
    noteClimbLaterShelfSeen('ana', 'new', NOON);
    setClimbLaterShelfHidden('ben', true);
    expect(readClimbLaterShelf('ana')).toEqual({ hidden: false, shownDay: '2026-12-25', lastSeenAt: NOON });
    expect(readClimbLaterShelf('ben')).toEqual({ hidden: true, shownDay: null, lastSeenAt: null });
  });

  it('keeps the day used through hiding it and bringing it back', () => {
    noteClimbLaterShelfSeen('ana', 'new', NOON);
    setClimbLaterShelfHidden('ana', true);
    setClimbLaterShelfHidden('ana', false);
    expect(readClimbLaterShelf('ana')).toEqual({ hidden: false, shownDay: '2026-12-25', lastSeenAt: NOON });
  });

  it('tells the shelf and the switch when it is hidden or brought back', () => {
    const { result } = renderHook(() => useClimbLaterShelfHidden('ana'));
    expect(result.current).toBe(false);
    act(() => setClimbLaterShelfHidden('ana', true));
    expect(result.current).toBe(true);
    act(() => setClimbLaterShelfHidden('ana', false));
    expect(result.current).toBe(false);
  });

  it('is hidden for nobody, and when the phone cannot be asked', () => {
    expect(renderHook(() => useClimbLaterShelfHidden(null)).result.current).toBe(true);
    // No native storage: the mock throws.
    resetClimbLaterShelfForTests(undefined);
    expect(readClimbLaterShelf('ana').hidden).toBe(true);
    resetClimbLaterShelfForTests({
      getString: () => {
        throw new Error('corrupt');
      },
      set: vi.fn(),
    });
    expect(readClimbLaterShelf('ana').hidden).toBe(true);
  });

  it('reads a damaged entry as hidden without making that permanent', () => {
    storage.values.set('ana', '{"hidden":"no"}');
    expect(readClimbLaterShelf('ana').hidden).toBe(true);
    noteClimbLaterShelfSeen('ana', 'continuing', NOON);
    expect(storage.values.get('ana')).toBe('{"hidden":"no"}');
    // The switch still brings it back.
    setClimbLaterShelfHidden('ana', false);
    expect(readClimbLaterShelf('ana')).toEqual({ hidden: false, shownDay: null, lastSeenAt: null });
  });
});
