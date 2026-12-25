// What the Points shelf keeps between launches (#8409): only whether the last
// standing had points, whether the account was private and whether the last
// standing said your rung is shown on other climbers' profiles, each false when
// nothing was kept or storage is missing, and all forgotten at an account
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
  readPointsShelfWasShownOnProfile,
  rememberPointsShelfHadStanding,
  rememberPointsShelfWasPrivate,
  rememberPointsShelfWasShownOnProfile,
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

  it('keeps whether your rung was shown on other profiles apart from the other two', () => {
    resetPointsShelfMemoryForTests(createFakeStorage());
    expect(readPointsShelfWasShownOnProfile()).toBe(false);
    rememberPointsShelfWasShownOnProfile(true);
    expect(readPointsShelfWasShownOnProfile()).toBe(true);
    expect(readPointsShelfHadStanding()).toBe(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
    rememberPointsShelfWasShownOnProfile(false);
    expect(readPointsShelfWasShownOnProfile()).toBe(false);
  });

  it('forgets every kept answer at an account boundary', () => {
    resetPointsShelfMemoryForTests(createFakeStorage());
    rememberPointsShelfHadStanding(true);
    rememberPointsShelfWasPrivate(true);
    rememberPointsShelfWasShownOnProfile(true);
    clearPointsShelfMemory();
    expect(readPointsShelfHadStanding()).toBe(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
    expect(readPointsShelfWasShownOnProfile()).toBe(false);
  });

  it('reads false and keeps nothing without native storage', () => {
    resetPointsShelfMemoryForTests(undefined);
    rememberPointsShelfHadStanding(true);
    rememberPointsShelfWasPrivate(true);
    rememberPointsShelfWasShownOnProfile(true);
    clearPointsShelfMemory();
    expect(readPointsShelfHadStanding()).toBe(false);
    expect(readPointsShelfWasPrivate()).toBe(false);
    expect(readPointsShelfWasShownOnProfile()).toBe(false);
  });
});
