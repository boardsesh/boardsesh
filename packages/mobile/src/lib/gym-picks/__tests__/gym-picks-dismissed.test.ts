// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import {
  gymPicksDismissedKey,
  isGymPicksDismissed,
  resetGymPicksDismissedForTests,
  setGymPicksDismissed,
  useGymPicksDismissed,
} from '../gym-picks-dismissed';

function memoryStorage() {
  const values = new Map<string, boolean>();
  return {
    values,
    getBoolean: (key: string) => values.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      values.set(key, value === true);
    },
    remove: (key: string) => values.delete(key),
  };
}

describe('gym picks dismissal store', () => {
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(() => {
    storage = memoryStorage();
    resetGymPicksDismissedForTests(storage);
  });

  afterEach(() => {
    resetGymPicksDismissedForTests(undefined);
  });

  it('keeps one key per gym', () => {
    setGymPicksDismissed('gym-a', true);
    expect(storage.values.get(gymPicksDismissedKey('gym-a'))).toBe(true);
    expect(isGymPicksDismissed('gym-a')).toBe(true);
    expect(isGymPicksDismissed('gym-b')).toBe(false);
  });

  it('forgets the key when the shelf is brought back', () => {
    setGymPicksDismissed('gym-a', true);
    setGymPicksDismissed('gym-a', false);
    expect(storage.values.has(gymPicksDismissedKey('gym-a'))).toBe(false);
    expect(isGymPicksDismissed('gym-a')).toBe(false);
  });

  it('re-renders every reader of a gym when one surface hides or restores it', () => {
    const gymPage = renderHook(() => useGymPicksDismissed('gym-a'));
    const climbs = renderHook(() => useGymPicksDismissed('gym-a'));
    const otherGym = renderHook(() => useGymPicksDismissed('gym-b'));
    expect(gymPage.result.current.dismissed).toBe(false);

    act(() => gymPage.result.current.dismiss());
    expect(gymPage.result.current.dismissed).toBe(true);
    expect(climbs.result.current.dismissed).toBe(true);
    expect(otherGym.result.current.dismissed).toBe(false);

    act(() => climbs.result.current.restore());
    expect(gymPage.result.current.dismissed).toBe(false);
  });

  it('does nothing without a gym', () => {
    const { result } = renderHook(() => useGymPicksDismissed(null));
    act(() => result.current.dismiss());
    expect(result.current.dismissed).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it('never hides anything when native storage is missing', () => {
    resetGymPicksDismissedForTests(undefined);
    setGymPicksDismissed('gym-a', true);
    expect(isGymPicksDismissed('gym-a')).toBe(false);
  });
});
