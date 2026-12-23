import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('server-only', () => ({}));
const approveMarketingDirectory = vi.hoisted(() => vi.fn());
const isMarketingDirectoryCandidate = vi.hoisted(() => vi.fn());
const getBoardDirectoryVisibility = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/marketing-document-cache.server', () => ({
  approveMarketingDirectory,
  isMarketingDirectoryCandidate,
}));
vi.mock('@/app/lib/boards/board-visibility.server', () => ({ getBoardDirectoryVisibility }));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);
vi.mock('next/navigation', () => ({ notFound }));

const getPosthogDistinctId = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/feature-flags/server-distinct-id', () => ({ getPosthogDistinctId }));

const fetchDirectoryPage = vi.hoisted(() => vi.fn());
const fetchFacetCounts = vi.hoisted(() => vi.fn());
vi.mock('../directory-data', () => ({ fetchDirectoryPage, fetchFacetCounts }));

const getServerTranslation = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/i18n/server', () => ({ getServerTranslation, loadServerResources: vi.fn() }));

vi.mock('@/app/lib/gym-funnel-analytics', () => ({
  trackGymFunnelEvent: vi.fn(),
  viewerStateFrom: (isAuthenticated: boolean) => (isAuthenticated ? 'signed-in' : 'signed-out'),
}));

const resolveGymFinderV2Web = vi.hoisted(() => vi.fn());
vi.mock('../finder/finder-flag', () => ({ resolveGymFinderV2Web }));

const { renderGymDirectory } = await import('../directory-page');

const props = { searchParams: Promise.resolve({}) };

beforeEach(() => {
  notFound.mockClear();
  approveMarketingDirectory.mockClear();
  isMarketingDirectoryCandidate.mockReturnValue(true);
  getBoardDirectoryVisibility.mockResolvedValue({ flags: {}, shareable: true });
  getPosthogDistinctId.mockReset().mockResolvedValue('user-uuid-1');
  resolveGymFinderV2Web.mockReset().mockResolvedValue({ enabled: false, shareable: true });
  fetchDirectoryPage.mockReset().mockResolvedValue({ ok: true, gyms: [], totalCount: 0 });
  fetchFacetCounts
    .mockReset()
    .mockResolvedValue({ ok: true, counts: { all: 10, kilter: 4, moonboard: 5, tension: 1 } });
  // The page reads `gyms` for itself and `marketing` for the store button
  // wording, so the mock resolves against whichever catalog was asked for.
  getServerTranslation.mockImplementation(async (namespace: string = 'gyms') => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: {},
    locale: 'en-US',
  }));
});

describe('shared gym snapshots', () => {
  it('uses fresh cards and counts for all anonymous base paths', async () => {
    getPosthogDistinctId.mockResolvedValue(null);
    for (const facet of ['all', 'kilter', 'tension', 'moonboard'] as const) {
      await renderGymDirectory(facet, props);
      expect(fetchDirectoryPage).toHaveBeenLastCalledWith(expect.anything(), { fresh: true });
      expect(fetchFacetCounts).toHaveBeenLastCalledWith(true);
      expect(approveMarketingDirectory).toHaveBeenLastCalledWith(facet === 'all' ? '/gyms' : '/gyms/' + facet);
    }
  });

  it('rejects signed-in, filtered, degraded and ineligible renders', async () => {
    await renderGymDirectory('all', props);
    getPosthogDistinctId.mockResolvedValue(null);
    await renderGymDirectory('all', { searchParams: Promise.resolve({ q: 'Bristol' }) });
    expect(fetchFacetCounts).toHaveBeenLastCalledWith(false);
    fetchFacetCounts.mockResolvedValueOnce({ ok: false });
    await renderGymDirectory('all', props);
    fetchDirectoryPage.mockResolvedValueOnce({ ok: false });
    await renderGymDirectory('all', props);
    getBoardDirectoryVisibility.mockResolvedValueOnce({ flags: {}, shareable: false });
    await renderGymDirectory('all', props);
    isMarketingDirectoryCandidate.mockReturnValue(false);
    await renderGymDirectory('all', props);
    expect(fetchFacetCounts).toHaveBeenLastCalledWith(false);
    expect(approveMarketingDirectory).not.toHaveBeenCalled();
  });
});

describe('store button (#6027)', () => {
  // The directory had no store link: 32 visitors in the 8 days measured, 0
  // store clicks. One button per page, with the directory's own link id.
  const storeButtons = (serialised: string) => serialised.match(/"placement":"gyms-directory"/g)?.length ?? 0;

  it('is on /gyms and on every board page', async () => {
    for (const facet of ['all', 'kilter', 'moonboard', 'tension'] as const) {
      const serialised = JSON.stringify(await renderGymDirectory(facet, { searchParams: Promise.resolve({}) }));

      expect(storeButtons(serialised), facet).toBe(1);
    }
  });

  it("says what the app is for, in the store's own button wording", async () => {
    const serialised = JSON.stringify(await renderGymDirectory('all', props));

    expect(serialised).toContain('Get the app');
    expect(serialised).toContain("Light up your gym's boards from your phone and log every send.");
    // The badges' own words, which are their images' alt text.
    expect(serialised).toContain('"ios":"Download on the App Store"');
    expect(serialised).toContain('"android":"Get it on Google Play"');
  });

  it('stays on an empty result page, where the search failed but the app still works', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 0 });

    expect(storeButtons(JSON.stringify(await renderGymDirectory('kilter', props)))).toBe(1);
  });

  it('is left off the outage page, which has one job', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: false });

    expect(storeButtons(JSON.stringify(await renderGymDirectory('all', props)))).toBe(0);
  });
});

describe('claim search entry', () => {
  it('passes the claim query to input focus and keeps the active facet', async () => {
    const tree = JSON.stringify(
      await renderGymDirectory('kilter', { searchParams: Promise.resolve({ claim: '1', q: 'Nine' }) }),
    );
    expect(tree).toContain('"focusSearch":true');
    // One anchor for every claim prompt: the search card, which clears the fixed header.
    expect(tree).toContain('/gyms/kilter?q=Nine&claim=1#gym-directory-search');
    expect(tree).not.toContain('#gym-directory-query');
  });
});

describe('reachability', () => {
  it('offers gym creation in every directory header and empty state', async () => {
    for (const facet of ['all', 'kilter', 'moonboard', 'tension'] as const) {
      const markup = JSON.stringify(await renderGymDirectory(facet, props));
      expect(markup.match(/"href":"\/gyms\/new"/g)?.length).toBe(2);
      expect(markup).toContain('Create gym');
    }
  });

  it('renders /gyms for anyone who asks, with no flag in the way', async () => {
    const element = await renderGymDirectory('all', props);

    expect(element).toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
    expect(fetchDirectoryPage).toHaveBeenCalledTimes(1);
    expect(fetchFacetCounts).toHaveBeenCalledTimes(1);
  });

  it('renders every facet route, not just /gyms', async () => {
    for (const facet of ['kilter', 'moonboard', 'tension'] as const) {
      await expect(renderGymDirectory(facet, { searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
    }
    expect(notFound).not.toHaveBeenCalled();
  });

  it('reads the session for the claim call-out, not for a gate', async () => {
    // The only thing left that needs a person: `viewerState` on the claim CTA.
    // A signed-out visitor gets the page either way — that is the whole point of
    // dropping the flag — so the read must never decide reachability.
    getPosthogDistinctId.mockResolvedValue(null);

    await expect(renderGymDirectory('all', props)).resolves.toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
    expect(getPosthogDistinctId).toHaveBeenCalledTimes(1);
  });

  it('asks for one page of results per request, never a drain loop', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 500 });

    await renderGymDirectory('all', { searchParams: Promise.resolve({ page: '3' }) });

    expect(fetchDirectoryPage).toHaveBeenCalledTimes(1);
    expect(fetchDirectoryPage).toHaveBeenCalledWith(expect.objectContaining({ page: 3 }), { fresh: false });
  });
});

describe('out-of-range pages', () => {
  it('404s a page past the real last page instead of serving an empty 200', async () => {
    // 30 gyms is two pages of 24. Page 3 is not a page.
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 30 });

    await expect(renderGymDirectory('kilter', { searchParams: Promise.resolve({ page: '3' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
  });

  it('serves the real last page', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 30 });

    await expect(renderGymDirectory('kilter', { searchParams: Promise.resolve({ page: '2' }) })).resolves.toBeTruthy();
  });

  it('404s past the crawl-trap ceiling without spending a query', async () => {
    await expect(renderGymDirectory('all', { searchParams: Promise.resolve({ page: '9999' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(fetchDirectoryPage).not.toHaveBeenCalled();
  });

  it('keeps page one of an empty result set as a 200 with the empty state', async () => {
    // "No gyms match that search" is an answer. "Page 40 of 2" is not a page.
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 0 });

    await expect(renderGymDirectory('all', props)).resolves.toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });

  it('does not 404 every page just because the backend is down', async () => {
    // A failed fetch has no totalCount to compare against; treating it as zero
    // would 404 page 2 for the length of an incident.
    fetchDirectoryPage.mockResolvedValue({ ok: false });

    await expect(renderGymDirectory('all', { searchParams: Promise.resolve({ page: '2' }) })).resolves.toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });
});

describe('backend failure', () => {
  it('renders the error state rather than a confident "0 gyms" when the list fails', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: false });

    const element = await renderGymDirectory('all', props);
    const markup = JSON.stringify(element);

    expect(markup).toContain("We can't reach the gym list right now");
    // The count-bearing body copy is suppressed entirely — stating a false zero
    // with total confidence is worse than an error page.
    expect(markup).not.toContain('have a board listed on Boardsesh');
  });

  it('renders the error state when the facet counts fail', async () => {
    fetchFacetCounts.mockResolvedValue({ ok: false });

    const markup = JSON.stringify(await renderGymDirectory('all', props));
    expect(markup).toContain("We can't reach the gym list right now");
    expect(markup).not.toContain('have a board listed on Boardsesh');
  });

  it('keeps the h1 so the page still says what it is', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: false });

    const markup = JSON.stringify(await renderGymDirectory('kilter', props));
    expect(markup).toContain('Gyms with a Kilter board');
  });
});

describe('the closing claim prompt', () => {
  const listedGym = {
    uuid: 'gym-1',
    slug: 'boulderwelt-muenchen-ost',
    name: 'Boulderwelt München Ost',
    address: null,
    latitude: null,
    longitude: null,
    isClaimed: false,
    boardSummaries: [],
  };

  // `viewerState` is the claim prompt's only prop, and nothing else on the page
  // carries one any more — so counting it counts the prompt.
  const claimPrompts = (markup: string) => (markup.match(/"viewerState"/g) ?? []).length;

  it('renders once for the page, not once per unclaimed row', async () => {
    fetchDirectoryPage.mockResolvedValue({
      ok: true,
      gyms: [listedGym, { ...listedGym, uuid: 'gym-2', slug: 'the-climbing-hangar' }],
      totalCount: 2,
    });

    expect(claimPrompts(JSON.stringify(await renderGymDirectory('all', props)))).toBe(1);
  });

  it('stays off an empty result page, where there is nothing to claim', async () => {
    fetchDirectoryPage.mockResolvedValue({ ok: true, gyms: [], totalCount: 0 });

    expect(claimPrompts(JSON.stringify(await renderGymDirectory('all', props)))).toBe(0);
  });
});

describe('gym-finder-v2-web', () => {
  const newlyListed = (markup: string) => markup.includes('Newly listed gyms');

  it("keeps today's directory while the flag is off", async () => {
    const markup = JSON.stringify(await renderGymDirectory('all', props));

    expect(newlyListed(markup)).toBe(false);
    expect(markup).toContain('Create gym');
  });

  it('renders the map page for every facet when the flag is on', async () => {
    resolveGymFinderV2Web.mockResolvedValue({ enabled: true, shareable: true });
    for (const facet of ['all', 'kilter', 'moonboard', 'tension'] as const) {
      const markup = JSON.stringify(await renderGymDirectory(facet, props));
      expect(newlyListed(markup), facet).toBe(true);
    }
    // Same h1 as the list page, so search snippets and the crawl contract do not move.
    expect(JSON.stringify(await renderGymDirectory('kilter', props))).toContain('Gyms with a Kilter board');
  });

  it('keeps claim mode on the directory, whose search card the claim link lands on', async () => {
    resolveGymFinderV2Web.mockResolvedValue({ enabled: true, shareable: true });

    const markup = JSON.stringify(await renderGymDirectory('all', { searchParams: Promise.resolve({ claim: '1' }) }));

    expect(newlyListed(markup)).toBe(false);
    expect(markup).toContain('"claimMode":true');
  });

  it('points the finder page’s claim prompt at claim mode', async () => {
    resolveGymFinderV2Web.mockResolvedValue({ enabled: true, shareable: true });
    fetchDirectoryPage.mockResolvedValue({
      ok: true,
      gyms: [
        { uuid: 'gym-1', slug: 'the-arch', name: 'The Arch', address: null, isClaimed: false, boardSummaries: [] },
      ],
      totalCount: 1,
    });

    const markup = JSON.stringify(await renderGymDirectory('all', props));

    expect(newlyListed(markup)).toBe(true);
    expect(markup).toContain('"href":"/gyms?claim=1#gym-directory-search"');
  });

  it('asks the flag for the person the session names', async () => {
    await renderGymDirectory('all', props);

    expect(resolveGymFinderV2Web).toHaveBeenCalledWith('user-uuid-1');
  });

  it('never shares a page whose flag answer PostHog did not give', async () => {
    getPosthogDistinctId.mockResolvedValue(null);
    resolveGymFinderV2Web.mockResolvedValue({ enabled: false, shareable: false });

    await renderGymDirectory('all', props);

    expect(approveMarketingDirectory).not.toHaveBeenCalled();
  });

  it('shares the map page at the edge for an anonymous base path', async () => {
    getPosthogDistinctId.mockResolvedValue(null);
    resolveGymFinderV2Web.mockResolvedValue({ enabled: true, shareable: true });

    await renderGymDirectory('tension', props);

    expect(approveMarketingDirectory).toHaveBeenLastCalledWith('/gyms/tension');
  });

  it('keeps the outage page when the list fails, flag or not', async () => {
    resolveGymFinderV2Web.mockResolvedValue({ enabled: true, shareable: true });
    fetchDirectoryPage.mockResolvedValue({ ok: false });

    const markup = JSON.stringify(await renderGymDirectory('all', props));
    expect(markup).toContain("We can't reach the gym list right now");
    expect(newlyListed(markup)).toBe(false);
  });
});
