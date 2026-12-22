// The gym map's search recents: the last five gyms and towns picked, kept on
// the device in AsyncStorage through the preference store.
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

describe('gym search recents', () => {
  it('puts the newest first, keeps one entry per gym or town, and stops at five', async () => {
    const { recordGymSearchRecent, loadGymSearchRecents, MAX_GYM_SEARCH_RECENTS } =
      await import('../gym-search-recents');
    expect(MAX_GYM_SEARCH_RECENTS).toBe(5);
    for (const index of [1, 2, 3, 4, 5, 6]) {
      await recordGymSearchRecent({ kind: 'gym', slug: `gym-${index}`, name: `Gym ${index}` });
    }
    await recordGymSearchRecent({ kind: 'place', label: 'Sheffield, England', lat: 53.38, lng: -1.47 });
    await recordGymSearchRecent({ kind: 'gym', slug: 'gym-4', name: 'Gym 4' });
    await loadGymSearchRecents();
    const stored = JSON.parse((await getMockStorage()).__raw('boardsesh:gym-finder-recents') ?? '[]') as {
      slug?: string;
      label?: string;
    }[];
    expect(stored.map((entry) => entry.slug ?? entry.label)).toEqual([
      'gym-4',
      'Sheffield, England',
      'gym-6',
      'gym-5',
      'gym-3',
    ]);
  });

  it('reads back what it stored and skips entries it cannot use', async () => {
    (await getMockStorage()).__setRaw(
      'boardsesh:gym-finder-recents',
      JSON.stringify([
        { kind: 'gym', slug: 'eustonwall', name: 'EustonWall' },
        { kind: 'place', label: 'Nowhere' },
        'garbage',
        { kind: 'place', label: 'Bristol, England', lat: 51.45, lng: -2.59 },
      ]),
    );
    const { recordGymSearchRecent, gymSearchRecentKey } = await import('../gym-search-recents');
    await recordGymSearchRecent({ kind: 'place', label: 'bristol, england', lat: 51.45, lng: -2.59 });
    const stored = JSON.parse((await getMockStorage()).__raw('boardsesh:gym-finder-recents') ?? '[]');
    expect(stored.map(gymSearchRecentKey)).toEqual(['place:bristol, england', 'gym:eustonwall']);
  });
});
