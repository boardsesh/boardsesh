import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import {
  getFollowerRetakeRequests,
  readLightingCompUuid,
  requestFollowerRetake,
  resetLightingDeviceForTests,
  setLightingCompUuid,
} from '../comp-lighting-device';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getString: (key: string) => values.get(key),
    set: (key: string, value: string) => {
      values.set(key, value);
    },
    remove: (key: string) => values.delete(key),
  };
}

describe('the lighting mark', () => {
  beforeEach(() => resetLightingDeviceForTests(memoryStorage()));

  it('is kept per account and cleared with null', () => {
    setLightingCompUuid('host-1', 'comp-1');
    expect(readLightingCompUuid('host-1')).toBe('comp-1');
    expect(readLightingCompUuid('host-2')).toBeNull();
    expect(readLightingCompUuid(null)).toBeNull();
    setLightingCompUuid('host-1', null);
    expect(readLightingCompUuid('host-1')).toBeNull();
  });

  it('lives in memory for the run when native storage is missing', () => {
    resetLightingDeviceForTests(null);
    setLightingCompUuid('host-1', 'comp-2');
    expect(readLightingCompUuid('host-1')).toBe('comp-2');
  });

  it('counts each Take it back, so the follower sees every press', () => {
    requestFollowerRetake();
    requestFollowerRetake();
    expect(getFollowerRetakeRequests()).toBe(2);
  });
});
