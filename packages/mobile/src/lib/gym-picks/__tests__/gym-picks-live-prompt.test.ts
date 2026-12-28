import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));

import {
  claimGymPicksLivePrompt,
  gymPicksLivePromptKey,
  resetGymPicksLivePromptForTests,
} from '../gym-picks-live-prompt';

function memoryStorage() {
  const values = new Map<string, boolean>();
  return {
    values,
    getBoolean: (key: string) => values.get(key),
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      values.set(key, value === true);
    },
  };
}

describe('the "Your picks are live" card, once per gym', () => {
  afterEach(() => {
    resetGymPicksLivePromptForTests(undefined);
  });

  it('shows the first time for a gym and never again', () => {
    const storage = memoryStorage();
    resetGymPicksLivePromptForTests(storage);
    expect(claimGymPicksLivePrompt('gym-1')).toBe(true);
    expect(storage.values.get(gymPicksLivePromptKey('gym-1'))).toBe(true);
    expect(claimGymPicksLivePrompt('gym-1')).toBe(false);
  });

  it('keeps each gym apart', () => {
    resetGymPicksLivePromptForTests(memoryStorage());
    expect(claimGymPicksLivePrompt('gym-1')).toBe(true);
    expect(claimGymPicksLivePrompt('gym-2')).toBe(true);
  });

  it('never shows on a phone that cannot remember it', () => {
    resetGymPicksLivePromptForTests(undefined);
    expect(claimGymPicksLivePrompt('gym-1')).toBe(false);
  });

  it('never shows when the storage throws', () => {
    resetGymPicksLivePromptForTests({
      getBoolean: () => {
        throw new Error('locked');
      },
      set: vi.fn(),
    });
    expect(claimGymPicksLivePrompt('gym-1')).toBe(false);
  });
});
