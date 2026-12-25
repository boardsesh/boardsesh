// What the Points shelf keeps between launches (#8409): only whether the last
// standing had points and whether the account was private, each false when
// nothing was kept or storage is missing, and both forgotten at an account
// boundary.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import {
  clearPointsShelfMemory,
  readPointsShelfHadStanding,
  readPointsShelfWasPrivate,
  rememberPointsShelfHadStanding,
  rememberPointsShelfWasPrivate,
  resetPointsShelfMemoryForTests,
} from '../points-shelf-memory';

function createFakeStorage() {
  const booleansByKey = new Map<string, boolean>();
  return {
    getBoolean: (key: string) => booleansByKey.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      booleansByKey.set(key, value === true);
    },
    remove: (key: string) => booleansByKey.delete(key),
  };
}

afterEach(() => {
  resetPointsShelfMemoryForTests(undefined);
});

describe('points shelf memory', () => {
  it('reads false until an answer is kept, then the kept answer', () => {
    resetPointsShelfMemoryForTests(createFakeStorage());
    expect(readPointsShelfHadStanding()).toBe(false);
    rememberPointsShelfHadStanding(true);
    expect(readPointsShelfHadStanding()).toBe(true);
    rememberPointsShelfHadStanding(false);
    expect(readPointsShelfHadStanding()).toBe(false);
  });

  it('keeps whether the account was private apart from whether it had points', () => {
    resetPointsShelfMemoryForTests(createFakeStorage());
    expect(readPointsShelfWasPrivate()).toBe(false);
    rememberPointsShelfWasPrivate(true);
    expect(readPointsShelfWasPrivate()).toBe(true);
    expect(readPointsShelfHadStanding()).toBe(false);
    rememberPointsShelfWasPrivate(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
  });

  it('forgets both kept answers at an account boundary', () => {
    resetPointsShelfMemoryForTests(createFakeStorage());
    rememberPointsShelfHadStanding(true);
    rememberPointsShelfWasPrivate(true);
    clearPointsShelfMemory();
    expect(readPointsShelfHadStanding()).toBe(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
  });

  it('reads false and keeps nothing without native storage', () => {
    resetPointsShelfMemoryForTests(undefined);
    rememberPointsShelfHadStanding(true);
    rememberPointsShelfWasPrivate(true);
    clearPointsShelfMemory();
    expect(readPointsShelfHadStanding()).toBe(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
  });
});
