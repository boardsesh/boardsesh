import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getFilterKey } from '../filter-key';
import type { ClimbFilters } from '../climb-filter-types';

vi.mock('expo-secure-store', () => {
  let storage: Record<string, string> = {};
  return {
    getItemAsync: vi.fn(async (key: string) => storage[key] ?? null),
    setItemAsync: vi.fn(async (key: string, value: string) => {
      storage[key] = value;
    }),
    deleteItemAsync: vi.fn(async (key: string) => {
      delete storage[key];
    }),
    __reset: () => {
      storage = {};
    },
  };
});

const defaultFilters: ClimbFilters = {
  sortBy: 'popular',
  sortOrder: 'desc',
  status: 'any',
};

describe('getFilterKey', () => {
  it('produces a stable key regardless of property insertion order', () => {
    const filtersA: ClimbFilters = { sortBy: 'popular', sortOrder: 'desc', status: 'any', minGrade: 10 };
    const filtersB: ClimbFilters = { minGrade: 10, sortOrder: 'desc', sortBy: 'popular', status: 'any' };
    expect(getFilterKey(filtersA, '')).toBe(getFilterKey(filtersB, ''));
  });

  it('includes search text in the key', () => {
    const keyWithText = getFilterKey(defaultFilters, 'hello');
    const keyWithoutText = getFilterKey(defaultFilters, '');
    expect(keyWithText).not.toBe(keyWithoutText);
  });

  it('differentiates filters with different values', () => {
    const filtersA: ClimbFilters = { ...defaultFilters, minGrade: 5 };
    const filtersB: ClimbFilters = { ...defaultFilters, minGrade: 10 };
    expect(getFilterKey(filtersA, '')).not.toBe(getFilterKey(filtersB, ''));
  });

  it('treats undefined optional fields as absent', () => {
    const filtersA: ClimbFilters = { sortBy: 'popular', sortOrder: 'desc', status: 'any' };
    const filtersB: ClimbFilters = { sortBy: 'popular', sortOrder: 'desc', status: 'any', minGrade: undefined };
    expect(getFilterKey(filtersA, '')).toBe(getFilterKey(filtersB, ''));
  });

  it('returns valid JSON', () => {
    const key = getFilterKey(defaultFilters, 'test');
    expect(() => JSON.parse(key)).not.toThrow();
  });
});

describe('getRecentFilters sanitizer', () => {
  beforeEach(async () => {
    const store = await import('expo-secure-store');
    (store as unknown as { __reset: () => void }).__reset();
  });

  async function seed(entries: unknown[]) {
    const store = await import('expo-secure-store');
    await store.setItemAsync('boardsesh_recent_filters', JSON.stringify(entries));
  }

  it('drops entries whose sortBy is not a known SortOption', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: '1',
        label: 'legacy',
        filters: { sortBy: 'newest', sortOrder: 'desc', status: 'any' },
        searchText: '',
        timestamp: 0,
      },
      {
        id: '2',
        label: 'ok',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', minGrade: 12 },
        searchText: '',
        timestamp: 1,
      },
    ]);
    const result = await getRecentFilters();
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe('2');
  });

  it('drops entries whose status is not a known StatusFilter', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: 'bad',
        label: 'x',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'mystery' },
        searchText: '',
        timestamp: 0,
      },
    ]);
    expect(await getRecentFilters()).toHaveLength(0);
  });

  it('returns an empty array if storage value is not an array', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed({ foo: 'bar' } as unknown as unknown[]);
    expect(await getRecentFilters()).toEqual([]);
  });

  it('strips auth-gated fields when isAuthenticated=false', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: '1',
        label: 'gated',
        filters: {
          sortBy: 'ascents',
          sortOrder: 'desc',
          status: 'any',
          hideAttempted: true,
          showOnlyCompleted: true,
          minUserRating: 4,
          onlyRatedByMe: true,
          onlyFavorited: true,
          minGrade: 10,
        },
        searchText: '',
        timestamp: 0,
      },
    ]);
    const result = await getRecentFilters({ isAuthenticated: false });
    expect(result[0]?.filters).not.toHaveProperty('hideAttempted');
    expect(result[0]?.filters).not.toHaveProperty('showOnlyCompleted');
    // The personal rating filters are auth-gated too — a replayed pill would
    // otherwise render as active while the backend ignores it.
    expect(result[0]?.filters).not.toHaveProperty('minUserRating');
    expect(result[0]?.filters).not.toHaveProperty('onlyRatedByMe');
    expect(result[0]?.filters).not.toHaveProperty('onlyFavorited');
    expect(result[0]?.filters.minGrade).toBe(10);
  });

  it.each([undefined, 20])('hides personal-beta recents signed out, including a grade of %s', async (minGrade) => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: 'personal-beta',
        label: 'Without beta from me',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', betaVideoFilter: 'without_my_beta', minGrade },
        searchText: '',
        timestamp: 1,
      },
      {
        id: 'public-beta',
        label: 'Without beta',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', betaVideoFilter: 'without_beta' },
        searchText: '',
        timestamp: 0,
      },
    ]);
    expect((await getRecentFilters({ isAuthenticated: false })).map(({ id }) => id)).toEqual(['public-beta']);
    // Reading signed out does not rewrite storage: the original search is
    // available again, with its matching label and choices, after sign-in.
    expect((await getRecentFilters({ isAuthenticated: true })).map(({ id }) => id)).toEqual([
      'personal-beta',
      'public-beta',
    ]);
  });

  it('normalizes entries missing status (legacy app versions) to status="any"', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: '1',
        label: 'pre-status',
        filters: { sortBy: 'ascents', sortOrder: 'desc', minGrade: 10 },
        searchText: '',
        timestamp: 0,
      },
    ]);
    const result = await getRecentFilters();
    expect(result).toHaveLength(1);
    expect(result[0]?.filters.status).toBe('any');
  });

  it('keeps auth-gated fields when isAuthenticated=true', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: '1',
        label: 'gated',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', hideAttempted: true },
        searchText: '',
        timestamp: 0,
      },
    ]);
    const result = await getRecentFilters({ isAuthenticated: true });
    expect(result[0]?.filters.hideAttempted).toBe(true);
  });

  it('caps a legacy/oversized blob at 10 entries, keeping the newest (array-order) first', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    // addRecentFilter trims on write, but a blob from an older build (or a future
    // store change) could carry more — every entry becomes a native menu element,
    // so the load must bound it. Newest is first in storage order.
    await seed(
      Array.from({ length: 15 }, (_unused, index) => ({
        id: `entry-${index}`,
        label: `Filter ${index}`,
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any' },
        searchText: `crimp ${index}`,
        timestamp: index,
      })),
    );
    const result = await getRecentFilters();
    expect(result).toHaveLength(10);
    expect(result[0]?.id).toBe('entry-0');
    expect(result[9]?.id).toBe('entry-9');
  });

  // The spray "Holds" filter is gone. A pill whose only filter was a hold
  // integrity value would replay as one that changes nothing, so it is dropped.
  // A pill that still filters, or still searches, keeps its place.
  it('drops a legacy pill left with no filter and no search text', async () => {
    const { getRecentFilters } = await import('../recent-filter-store');
    await seed([
      {
        id: 'holds-only',
        label: 'Lost holds',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', holdIntegrity: 'broken' },
        searchText: '',
        timestamp: 2,
      },
      {
        id: 'holds-and-grade',
        label: 'V5, lost holds',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', holdIntegrity: 'broken', minGrade: 20 },
        searchText: '',
        timestamp: 1,
      },
      {
        id: 'holds-and-text',
        label: 'arete',
        filters: { sortBy: 'ascents', sortOrder: 'desc', status: 'any', holdIntegrity: 'intact' },
        searchText: 'arete',
        timestamp: 0,
      },
    ]);
    const result = await getRecentFilters();
    expect(result.map((entry) => entry.id)).toEqual(['holds-and-grade', 'holds-and-text']);
    for (const entry of result) {
      expect(entry.filters).not.toHaveProperty('holdIntegrity');
    }
  });
});

describe('addRecentFilter', () => {
  beforeEach(async () => {
    const store = await import('expo-secure-store');
    (store as unknown as { __reset: () => void }).__reset();
  });

  it('records the board the search was made on', async () => {
    const { addRecentFilter, getRecentFilters } = await import('../recent-filter-store');
    await addRecentFilter('V3 crimp', { ...defaultFilters, sortBy: 'ascents', minGrade: 16 }, 'crimp', 'kilter|1|10|1');
    const [saved] = await getRecentFilters();
    expect(saved).toMatchObject({ label: 'V3 crimp', searchText: 'crimp', boardKey: 'kilter|1|10|1' });
  });

  it('keeps the same named search on two boards as two recents', async () => {
    const { addRecentFilter, getRecentFilters } = await import('../recent-filter-store');
    const filters = { ...defaultFilters, sortBy: 'ascents' as const, minGrade: 16 };
    await addRecentFilter('V3 crimp', filters, 'crimp', 'kilter|1|10|1');
    await addRecentFilter('V3 crimp', filters, 'crimp', 'tension|10|6|12');
    expect((await getRecentFilters()).map((entry) => entry.boardKey)).toEqual(['tension|10|6|12', 'kilter|1|10|1']);
  });

  it('keeps one recent for the same search without a name, whatever the board', async () => {
    const { addRecentFilter, getRecentFilters } = await import('../recent-filter-store');
    const filters = { ...defaultFilters, sortBy: 'ascents' as const, minGrade: 16 };
    await addRecentFilter('V3', filters, '', 'kilter|1|10|1');
    await addRecentFilter('V3', filters, '', 'tension|10|6|12');
    expect((await getRecentFilters()).map((entry) => entry.boardKey)).toEqual(['tension|10|6|12']);
  });

  it('replaces a named recent saved before boards were recorded', async () => {
    const store = await import('expo-secure-store');
    const filters = { ...defaultFilters, sortBy: 'ascents' as const, minGrade: 16 };
    await store.setItemAsync(
      'boardsesh_recent_filters',
      JSON.stringify([{ id: 'legacy', label: 'V3 crimp', filters, searchText: 'crimp', timestamp: 0 }]),
    );
    const { addRecentFilter, getRecentFilters } = await import('../recent-filter-store');
    await addRecentFilter('V3 crimp', filters, 'crimp', 'kilter|1|10|1');
    expect((await getRecentFilters()).map((entry) => entry.boardKey)).toEqual(['kilter|1|10|1']);
  });
});
