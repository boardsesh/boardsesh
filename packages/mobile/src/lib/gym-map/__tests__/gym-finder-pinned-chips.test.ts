// The gym map's pinned board-type chips, kept on the device in AsyncStorage
// through the pinned-chips store.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => {
  let storage: Record<string, string> = {};
  return {
    default: {
      getItem: vi.fn(async (key: string) => storage[key] ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        storage[key] = value;
      }),
      removeItem: vi.fn(async (key: string) => {
        delete storage[key];
      }),
      __reset: () => {
        storage = {};
      },
      __setRaw: (key: string, value: string) => {
        storage[key] = value;
      },
      __raw: (key: string) => storage[key],
    },
  };
});

async function getMockStorage() {
  return (await import('@react-native-async-storage/async-storage')).default as unknown as {
    __reset: () => void;
    __setRaw: (key: string, value: string) => void;
    __raw: (key: string) => string | undefined;
  };
}

beforeEach(async () => {
  vi.resetModules();
  (await getMockStorage()).__reset();
});

describe('gym finder pinned chips', () => {
  it('keeps its own storage key, apart from every other surface', async () => {
    const { GYM_FINDER_PINNED_CHIPS_STORAGE_KEY } = await import('../gym-finder-pinned-chips');
    const { STORAGE_KEY } = await import('../../pinned-chips-store');
    const { LOGBOOK_PINNED_CHIPS_STORAGE_KEY } = await import('../../logbook-pinned-chips-store');
    expect(GYM_FINDER_PINNED_CHIPS_STORAGE_KEY).toBe('pinnedGymFinderChips');
    expect(GYM_FINDER_PINNED_CHIPS_STORAGE_KEY).not.toBe(STORAGE_KEY);
    expect(GYM_FINDER_PINNED_CHIPS_STORAGE_KEY).not.toBe(LOGBOOK_PINNED_CHIPS_STORAGE_KEY);
  });

  it('starts with Kilter, Tension and MoonBoard', async () => {
    const { gymFinderPinnedChipsStore } = await import('../gym-finder-pinned-chips');
    expect(await gymFinderPinnedChipsStore.load()).toEqual(['kilter', 'tension', 'moonboard']);
  });

  it('pins a long-tail type last, and never a spray wall', async () => {
    const { gymFinderPinnedChipsStore } = await import('../gym-finder-pinned-chips');
    await gymFinderPinnedChipsStore.toggle('decoy');
    expect(await gymFinderPinnedChipsStore.load()).toEqual(['kilter', 'tension', 'moonboard', 'decoy']);
    expect(gymFinderPinnedChipsStore.catalog).not.toContain('spray');
  });

  it('drops a saved type the finder does not list', async () => {
    (await getMockStorage()).__setRaw('pinnedGymFinderChips', JSON.stringify(['spray', 'tension', 'kilter']));
    const { gymFinderPinnedChipsStore } = await import('../gym-finder-pinned-chips');
    expect(await gymFinderPinnedChipsStore.load()).toEqual(['tension', 'kilter']);
  });

  it('keeps every type unpinned after a restart', async () => {
    const { gymFinderPinnedChipsStore } = await import('../gym-finder-pinned-chips');
    for (const boardType of ['kilter', 'tension', 'moonboard'] as const) {
      await gymFinderPinnedChipsStore.toggle(boardType);
    }
    expect((await getMockStorage()).__raw('pinnedGymFinderChips')).toBe('[]');

    vi.resetModules();
    const restarted = await import('../gym-finder-pinned-chips');
    expect(await restarted.gymFinderPinnedChipsStore.load()).toEqual([]);
  });

  it('falls back to the defaults when every saved type drops out', async () => {
    (await getMockStorage()).__setRaw('pinnedGymFinderChips', JSON.stringify(['spray']));
    const { gymFinderPinnedChipsStore } = await import('../gym-finder-pinned-chips');
    expect(await gymFinderPinnedChipsStore.load()).toEqual(['kilter', 'tension', 'moonboard']);
  });
});
