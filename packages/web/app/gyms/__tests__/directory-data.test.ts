import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { DirectoryQuery } from '../directory-facets';

const { request, live } = vi.hoisted(() => ({ request: vi.fn(), live: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/app/lib/graphql/server-cached-client', () => ({
  createCachedGraphQLQuery: () => request,
  executeGraphQLInternal: live,
}));
import { fetchDirectoryPage, fetchFacetCounts } from '../directory-data';

const query: DirectoryQuery = { query: '', boardTypes: [], latitude: null, longitude: null, radiusKm: null, page: 1 };

beforeEach(() => {
  request.mockReset().mockResolvedValue({ searchGyms: { gyms: [], totalCount: 0 } });
});

describe('directory query isolation', () => {
  it('bypasses stale cards and facet counts for a new edge fill', async () => {
    live.mockReset().mockResolvedValue({ searchGyms: { gyms: [], totalCount: 3 } });
    expect(await fetchDirectoryPage(query, { fresh: true })).toMatchObject({ ok: true, totalCount: 3 });
    expect(await fetchFacetCounts(true)).toMatchObject({
      ok: true,
      counts: { all: 3, kilter: 3, moonboard: 3, tension: 3 },
    });
    expect(request).not.toHaveBeenCalled();
    expect(live).toHaveBeenCalledTimes(5);
    expect(live).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { input: { limit: 24, offset: 0, requireSlug: true, requireLocation: true } },
      expect.anything(),
    );
  });

  it('searches the selected city by coordinates without using its label as gym text', async () => {
    await fetchDirectoryPage({
      ...query,
      place: 'Sydney, New South Wales, Australia',
      latitude: -33.86785,
      longitude: 151.20732,
      radiusKm: 50,
    });
    expect(request).toHaveBeenCalledWith({
      input: {
        requireSlug: true,
        requireLocation: true,
        latitude: -33.86785,
        longitude: 151.20732,
        radiusKm: 50,
        limit: 24,
        offset: 0,
      },
    });
  });
  it('keeps the normal directory at 24 results without claimed priority', async () => {
    await fetchDirectoryPage({ ...query, page: 2 });
    expect(request).toHaveBeenCalledWith({
      input: { requireSlug: true, requireLocation: true, limit: 24, offset: 24 },
    });
  });

  it('sends homepage ordering and size to the backend as distinct cache arguments', async () => {
    await fetchDirectoryPage(query, { prioritizeClaimed: true, limit: 4 });
    expect(request).toHaveBeenCalledWith({
      input: { requireSlug: true, requireLocation: true, prioritizeClaimed: true, limit: 4, offset: 0 },
    });
  });

  it('does not prioritize claimed gyms in ordinary proximity searches', async () => {
    await fetchDirectoryPage({ ...query, latitude: -33.86, longitude: 151.2, radiusKm: 25 });
    expect(request).toHaveBeenCalledWith({
      input: {
        requireSlug: true,
        requireLocation: true,
        latitude: -33.86,
        longitude: 151.2,
        radiusKm: 25,
        limit: 24,
        offset: 0,
      },
    });
  });
});
