import { buildSchema, graphql } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ClimbSearchContext } from '../../shared/types';
import { climbFieldResolvers } from '../field-resolvers';

const { search, read, write } = vi.hoisted(() => ({
  search: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock('../../../../db/queries/climbs/index', () => ({ searchClimbs: search }));
vi.mock('../../../../services/search-cache', () => ({
  searchCache: { buildCacheKey: () => 'page', getCachedResult: read, setCachedResult: write },
  DEFAULT_SEARCH_CACHE_TTL: 60,
}));
vi.mock('../search-metrics', () => ({ logSearchClimbsMetrics: vi.fn() }));

function context(userId?: string): ClimbSearchContext {
  return {
    params: { board_name: 'kilter', layout_id: 1, size_id: 10, set_ids: [1, 20], angle: 40 },
    searchParams: { page: 0, pageSize: 30, sortBy: 'ascents', sortOrder: 'desc' },
    userId,
    _isCacheable: !userId,
  };
}

const schema = buildSchema(`
  type Query { searchClimbs: ClimbSearchResult }
  type ClimbSearchResult { climbs: [Climb], hasMore: Boolean }
  type Climb { uuid: String }
`);
const page = { climbs: [{ uuid: 'first' }], hasMore: true };

describe('search page sharing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    read.mockResolvedValue(null);
    search.mockResolvedValue(page);
  });

  it.each(['climbs { uuid } hasMore', 'hasMore climbs { uuid }'])('loads one page for %s', async (fields) => {
    const result = await graphql({
      schema,
      source: `{ searchClimbs { ${fields} } }`,
      rootValue: { searchClimbs: context() },
      fieldResolver: (parent, args, ctx, info) => {
        if (info.parentType.name === 'ClimbSearchResult') {
          return climbFieldResolvers[info.fieldName as 'climbs' | 'hasMore'](parent);
        }
        return parent[info.fieldName];
      },
    });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ searchClimbs: page });
    expect(search).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('shares a Redis hit including a false hasMore', async () => {
    const parent = context();
    read.mockResolvedValue({ climbs: [], hasMore: false });
    expect(await Promise.all([climbFieldResolvers.hasMore(parent), climbFieldResolvers.climbs(parent)])).toEqual([
      false,
      [],
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
  });

  it('isolates viewer searches and bypasses Redis', async () => {
    const first = context('first');
    const second = context('second');
    search.mockResolvedValueOnce(page).mockResolvedValueOnce({ climbs: [], hasMore: false });
    expect(
      await Promise.all(
        [first, second].map((parent) =>
          Promise.all([climbFieldResolvers.climbs(parent), climbFieldResolvers.hasMore(parent)]),
        ),
      ),
    ).toEqual([
      [page.climbs, true],
      [[], false],
    ]);
    expect(search).toHaveBeenCalledTimes(2);
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('shares a failure and allows a later retry', async () => {
    const parent = context();
    const error = new Error('offline');
    search.mockRejectedValueOnce(error);
    const results = await Promise.allSettled([climbFieldResolvers.climbs(parent), climbFieldResolvers.hasMore(parent)]);
    expect(results).toEqual(Array(2).fill({ status: 'rejected', reason: error }));
    expect(await climbFieldResolvers.hasMore(parent)).toBe(true);
    expect(search).toHaveBeenCalledTimes(2);
  });
});
