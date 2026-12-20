import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { SEARCH_GYMS_DIRECTORY_COUNTS } from '@boardsesh/graphql/operations';
import type { DirectoryQuery } from '../directory-facets';

const { request, live } = vi.hoisted(() => ({ request: vi.fn(), live: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/app/lib/graphql/server-cached-client', () => ({
  createCachedGraphQLQuery: () => request,
  executeGraphQLInternal: live,
}));
import { fetchDirectoryPage, fetchFacetCounts } from '../directory-data';

const query: DirectoryQuery = { query: '', boardTypes: [], latitude: null, longitude: null, radiusKm: null, page: 1 };
const facets = {
  all: { totalCount: 30 },
  kilter: { totalCount: 20 },
  moonboard: { totalCount: 18 },
  tension: { totalCount: 0 },
};
const counts = { all: 30, kilter: 20, moonboard: 18, tension: 0 };

beforeEach(() => {
  live.mockReset();
  request.mockReset().mockResolvedValue({ searchGyms: { gyms: [], totalCount: 0 } });
});

describe('directory query isolation', () => {
  it('bypasses stale cards and facet counts for a new edge fill', async () => {
    live.mockResolvedValueOnce({ searchGyms: { gyms: [], totalCount: 3 } }).mockResolvedValueOnce(facets);
    expect(await fetchDirectoryPage(query, { fresh: true })).toMatchObject({ ok: true, totalCount: 3 });
    expect(await fetchFacetCounts(true)).toEqual({ ok: true, counts });
    expect(request).not.toHaveBeenCalled();
    expect(live).toHaveBeenCalledTimes(2);
    expect(live).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { input: { limit: 24, offset: 0, requireSlug: true, requireLocation: true } },
      expect.anything(),
    );
    expect(live).toHaveBeenNthCalledWith(2, SEARCH_GYMS_DIRECTORY_COUNTS, undefined, expect.anything());
  });

  it('keeps spray walls out of the card and map props even if returned by a cached query', async () => {
    const catalogue = { boardType: 'kilter', angle: 40 };
    const card = { slug: 'gym', boardSummaries: [catalogue, { boardType: 'spray', angle: 20 }] };
    request.mockResolvedValueOnce({ searchGyms: { gyms: [card], totalCount: 1 } });
    expect(await fetchDirectoryPage(query)).toEqual({
      ok: true,
      gyms: [{ slug: 'gym', boardSummaries: [catalogue] }],
      totalCount: 1,
    });
  });

  it('loads all four cached totals together for ordinary requests', async () => {
    request.mockResolvedValueOnce(facets);
    expect(await fetchFacetCounts()).toEqual({ ok: true, counts });
    expect(request).toHaveBeenCalledTimes(1);
    expect(live).not.toHaveBeenCalled();
  });

  it.each([undefined, null, -1, 1.5, '0'])(
    'hides cached and live counts given an invalid total of %s',
    async (totalCount) => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const partial = { ...facets, moonboard: { totalCount } };
        request.mockResolvedValueOnce(partial);
        live.mockResolvedValueOnce(partial);
        expect(await fetchFacetCounts()).toEqual({ ok: false });
        expect(await fetchFacetCounts(true)).toEqual({ ok: false });
      } finally {
        errorLog.mockRestore();
      }
    },
  );

  it('hides all counts when a live facet request fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      live.mockRejectedValueOnce(new Error('unavailable'));
      expect(await fetchFacetCounts(true)).toEqual({ ok: false });
      expect(request).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
    }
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
