import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { PopularBoardConfig } from '@boardsesh/shared-schema';
import { CLIMB_URLS_PER_SHARD, MAX_SHARD_BYTES, pagedShardByteBudget } from '../sitemap-xml';
import type { SitemapItem } from '../entries';

vi.mock('server-only', () => ({}));
// Authorization is exercised separately in privacy-filter.test.ts. This flag
// models a wall being withdrawn between two requests for the same gzip URL.
const visibility = vi.hoisted(() => ({ hidden: false, checks: 0 }));
vi.mock('../privacy-filter', () => ({
  filterPublicSitemapItems: async <Item>(items: Item[]) => {
    visibility.checks += 1;
    return visibility.hidden ? [] : items;
  },
}));

const KILTER_CONFIG: PopularBoardConfig = {
  boardType: 'kilter',
  layoutId: 1,
  layoutName: 'Kilter Board Original',
  sizeId: 10,
  sizeName: '12 x 12 with kickboard',
  sizeDescription: '12 x 12 Square',
  setIds: [1, 20],
  setNames: ['Bolt Ons', 'Screw Ons'],
  climbCount: 4200,
  totalAscents: 99,
  boardCount: 12,
  displayName: 'Kilter Original 12x12',
};

vi.mock('../board-config-source', () => ({
  getSitemapClimbConfigsOrThrow: async () => [KILTER_CONFIG],
  getBoardsShardConfigsOrThrow: async () => [KILTER_CONFIG],
}));
vi.mock('../playlist-query', () => ({
  fetchPlaylistSitemapRows: async () => [{ uuid: 'abc-123', updatedAt: new Date('2026-04-30T00:00:00.000Z') }],
}));
// A healthy setters shard, so the assertions below read the CLIMBS shard's
// degrade state rather than a fixture side effect. `setters` is `expectsUrls`,
// so a zero-item summary is itself a degrade — correct behaviour, and not what
// this file is about.
vi.mock('../setter-query', () => ({
  fetchSetterSitemapSummary: async () => ({ itemCount: 1, lastModified: new Date('2026-04-30T00:00:00.000Z') }),
  buildSetterSitemapItems: async () => [{ path: '/setter/marco', changeFrequency: 'weekly' as const, priority: 0.5 }],
}));

const LAST_MODIFIED = new Date('2026-05-04T11:22:33.000Z');

const climbs = vi.hoisted(() => ({
  itemCount: 3,
  /** Length of the list the BUILD returns; null means "same as itemCount". */
  builtCount: null as number | null,
  summaryThrows: false,
  summaryHangs: false,
  buildThrows: false,
  buildsEmpty: false,
  pathLength: 0,
  summaryCalls: 0,
  buildCalls: 0,
  /** What the per-page lastmod aggregate answers; empty means "store empty, use the uniform value". */
  pageLastmods: [] as (Date | null)[],
  pageLastmodsThrow: false,
  /** Which path the store says answered. `undefined` is a build that reports none. */
  summarySource: 'store' as 'store' | 'live' | undefined,
  pageSource: 'store' as 'store' | 'live' | undefined,
}));

// The index and the shard route both read the store (#4523/#4552): the summary
// through `fetchClimbShardSummary`, the page through `buildClimbShardPage`.
// WHICH internal path answered — stored rows, the empty-store live fallback, a
// read that threw — is climb-store.test.ts's job; from here each is just its
// CONTRACT, and every assertion in this file is the same one it was before the
// store existed. The mock page build slices a full fake list exactly the way the
// real fallback does, so the handler's slice/epoch checks stay exercised.
vi.mock('../climb-store', () => ({
  fetchClimbShardSummary: async () => {
    climbs.summaryCalls += 1;
    if (climbs.summaryThrows) {
      throw new Error('climbs summary unavailable');
    }
    // A summary that never settles: the failure a try/catch cannot see.
    if (climbs.summaryHangs) {
      return new Promise<never>(() => {});
    }
    return {
      itemCount: climbs.itemCount,
      lastModified: new Date('2026-05-04T11:22:33.000Z'),
      source: climbs.summarySource,
    };
  },
  buildClimbShardPage: async (page: number) => {
    climbs.buildCalls += 1;
    if (climbs.buildThrows) {
      throw new Error('climbs builder exploded');
    }
    if (climbs.buildsEmpty) {
      return { items: [], totalItems: 0, source: climbs.pageSource };
    }
    // Padding lives in the PATH, so the byte guard is driven by a real rendered
    // body rather than by mutating the constant it is supposed to enforce.
    const padding = climbs.pathLength > 0 ? 'x'.repeat(climbs.pathLength) : '';
    const built = Array.from({ length: climbs.builtCount ?? climbs.itemCount }, (_, index) => ({
      path: `/kilter/original/12x12-square/screw_bolt/40/view/climb-${index}${padding}`,
      lastModified: new Date('2026-05-04T11:22:33.000Z'),
    })) satisfies SitemapItem[];
    const start = (page - 1) * 10_000;
    return { items: built.slice(start, start + 10_000), totalItems: built.length, source: climbs.pageSource };
  },
  fetchStoredClimbPageLastmods: async () => {
    if (climbs.pageLastmodsThrow) {
      throw new Error('lastmod aggregate unavailable');
    }
    return climbs.pageLastmods;
  },
}));

const {
  CLIMB_SOURCE_HEADER,
  PAGED_SHARD_REGISTRY,
  buildSitemapIndexXml,
  pagedSitemapShardEnabled,
  pagedShardRouteHandler,
  sitemapIndexRouteHandler,
} = await import('../shard-registry');

async function readGzipXml(response: Response): Promise<string> {
  return gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8');
}

beforeEach(() => {
  visibility.hidden = false;
  visibility.checks = 0;
  vi.stubEnv('CLIMB_SITEMAPS_ENABLED', 'true');
  climbs.itemCount = 3;
  climbs.builtCount = null;
  climbs.summaryThrows = false;
  climbs.summaryHangs = false;
  climbs.buildThrows = false;
  climbs.buildsEmpty = false;
  climbs.pathLength = 0;
  climbs.summaryCalls = 0;
  climbs.buildCalls = 0;
  climbs.pageLastmods = [];
  climbs.pageLastmodsThrow = false;
  climbs.summarySource = 'store';
  climbs.pageSource = 'store';
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the paged climbs shard', () => {
  it('leaves future paged shards enabled unless they opt into a gate', () => {
    expect(pagedSitemapShardEnabled({})).toBe(true);
  });

  it('registers the climbs shard as default-locale-only, on its own cache window', () => {
    const shard = PAGED_SHARD_REGISTRY.find((candidate) => candidate.id === 'climbs')!;
    expect(shard).toBeDefined();
    expect(shard.routeDirectory).toBe('climbs');
    expect(shard.expansion).toBe('default-locale-only');
    expect(shard.urlsPerShard).toBe(CLIMB_URLS_PER_SHARD);
    expect(shard.expectsUrls).toBe(true);
    expect(shard.pagePath(2)).toBe('/sitemaps/climbs/2.xml.gz');
  });

  it.each(['1.xml', '1.xml.gz'])('returns a cacheable 410 for disabled %s without reading the store', async (page) => {
    vi.stubEnv('CLIMB_SITEMAPS_ENABLED', 'TRUE');

    const response = await pagedShardRouteHandler('climbs', page);

    expect(response.status).toBe(410);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=3600, must-revalidate');
    expect(climbs.summaryCalls).toBe(0);
    expect(climbs.buildCalls).toBe(0);
  });

  it('redirects legacy XML to gzip without building or publishing climb URLs', async () => {
    const response = await pagedShardRouteHandler('climbs', '1.xml');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sitemaps/climbs/1.xml.gz');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBeNull();
    expect(await response.text()).toBe('');
    expect(climbs.summaryCalls).toBe(1);
    expect(climbs.buildCalls).toBe(0);
    expect(visibility.checks).toBe(0);
  });

  it('serves gzip without caching privacy-filtered climb URLs', async () => {
    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await readGzipXml(response)).toContain('<urlset');
  });

  it('serves a full climb shard as a much smaller gzip file without encoding negotiation', async () => {
    climbs.itemCount = CLIMB_URLS_PER_SHARD;
    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');
    const compressed = Buffer.from(await response.arrayBuffer());
    const plain = gunzipSync(compressed).toString('utf8');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBe('store');
    expect(plain.match(/<url>/g)).toHaveLength(CLIMB_URLS_PER_SHARD);
    expect(plain).toContain(`/view/climb-${CLIMB_URLS_PER_SHARD - 1}</loc>`);
    expect(compressed.byteLength).toBeLessThan(Buffer.byteLength(plain) / 5);
  });

  it('rechecks publication visibility before each gzip response', async () => {
    const initial = await pagedShardRouteHandler('climbs', '1.xml.gz');
    expect(gunzipSync(Buffer.from(await initial.arrayBuffer())).toString()).toContain('<url>');

    visibility.hidden = true;
    const withdrawn = await pagedShardRouteHandler('climbs', '1.xml.gz');
    expect(withdrawn.headers.get('cache-control')).toBe('private, no-store');
    expect(gunzipSync(Buffer.from(await withdrawn.arrayBuffer())).toString()).not.toContain('<url>');
    expect(visibility.checks).toBe(2);
  });

  it('emits one URL per climb with no hreflang block and no xhtml namespace', async () => {
    // The whole reason the climb shards exist in this shape: four locales with a
    // five-entry alternates block each is ~36 MB per 45k-URL shard.
    const body = await readGzipXml(await pagedShardRouteHandler('climbs', '1.xml.gz'));

    expect(body.match(/<url>/g)).toHaveLength(3);
    expect(body).not.toContain('xmlns:xhtml');
    expect(body).not.toContain('<xhtml:link');
    expect(body).not.toContain('/es/kilter/');
    expect(body).toContain('<lastmod>2026-05-04T11:22:33.000Z</lastmod>');
  });

  it('404s a malformed or out-of-range page rather than 503ing it', async () => {
    // A page that was never valid is not transient: 503 would have the crawler
    // retry forever.
    // The zero-padded forms are the same doctrine: `Number('007')` is 7, so a
    // `\\d+` parser gives every real page an unbounded family of alias URLs that
    // each 200 under the six-hour cache header and each look to Search Console
    // like a separate submission of the same URLs.
    for (const page of [
      '0.xml',
      'abc.xml',
      '1.txt',
      '999.xml',
      '-1.xml',
      '01.xml',
      '007.xml',
      '0000001.xml',
      '0.xml.gz',
      '01.xml.gz',
      '999.xml.gz',
      '1.xml.gz.gz',
      '9007199254740992.xml',
      '9007199254740992.xml.gz',
    ]) {
      const response = await pagedShardRouteHandler('climbs', page);
      expect(response.status, page).toBe(404);
      expect(response.headers.get('cache-control'), page).toBe('no-store');
      expect(response.headers.get('location'), page).toBeNull();
    }
  });

  it('derives the page count from the summary — never from a hardcoded number', async () => {
    climbs.itemCount = 0;
    expect((await pagedShardRouteHandler('climbs', '1.xml.gz')).status).toBe(404);

    climbs.itemCount = CLIMB_URLS_PER_SHARD;
    expect((await pagedShardRouteHandler('climbs', '1.xml.gz')).status).toBe(200);
    expect((await pagedShardRouteHandler('climbs', '2.xml.gz')).status).toBe(404);

    climbs.itemCount = CLIMB_URLS_PER_SHARD + 1;
    expect((await pagedShardRouteHandler('climbs', '2.xml.gz')).status).toBe(200);
    expect((await pagedShardRouteHandler('climbs', '3.xml.gz')).status).toBe(404);
  });

  it('503s the gzip file past the uncompressed byte budget', async () => {
    // Driven by a fixture of long paths, not by mutating the budget: the guard
    // has to measure the body it is about to serve. The padding is derived from
    // the page size rather than hardcoded, because a hardcoded 500 that used to
    // clear a 4 MB cap stops exceeding a raised one and the test goes on passing
    // while proving nothing.
    const budget = pagedShardByteBudget(CLIMB_URLS_PER_SHARD);
    const paddingChars = Math.ceil(budget / CLIMB_URLS_PER_SHARD) + 1;
    climbs.itemCount = CLIMB_URLS_PER_SHARD;
    climbs.pathLength = paddingChars;

    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(CLIMB_URLS_PER_SHARD * paddingChars).toBeGreaterThan(budget);
  });

  it('sizes the page budget to the page, not to the protocol backstop', async () => {
    // The regression this exists for is a per-URL cost that multiplied, not a
    // shard that grew: fanning the climbs pages out to locales adds the hreflang
    // block `entries.ts` warns against and takes a page from ~2.5 MB to ~8.7 MB.
    // Against `MAX_SHARD_BYTES` (45 MB) that page serves silently.
    const budget = pagedShardByteBudget(CLIMB_URLS_PER_SHARD);
    expect(budget).toBeLessThan(MAX_SHARD_BYTES);
    expect(budget).toBeLessThan(CLIMB_URLS_PER_SHARD * 866);
    // ...and still above the worst page the shard actually renders: MoonBoard
    // Masters 2019's 92-character set slug costs 297 B/URL, measured through the
    // real builders in `moonboard-canonical-identity.test.ts`. This was written
    // against 250 while the shard was Kilter and Tension only.
    expect(budget).toBeGreaterThan(CLIMB_URLS_PER_SHARD * 297);
  });

  it('503s when the builder throws', async () => {
    climbs.buildThrows = true;
    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('503s when a page the summary listed builds nothing', async () => {
    climbs.buildsEmpty = true;
    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');
    expect(response.status).toBe(503);
  });

  it('503s until an older item epoch catches up with a summary-advertised page', async () => {
    // The summary lives in the Next Data Cache (global) and the item list in an
    // in-process TTL (per instance), so their epochs are independent: a warm
    // instance holding exactly one page of items can meet a refreshed summary
    // reporting one more. The page is newly valid, so 404 would tell Googlebot a
    // transiently empty cached slice is permanently absent.
    climbs.itemCount = CLIMB_URLS_PER_SHARD + 1;
    climbs.builtCount = CLIMB_URLS_PER_SHARD;

    const response = await pagedShardRouteHandler('climbs', '2.xml.gz');

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it.each(['1.xml', '1.xml.gz'])('503s %s when the summary itself fails', async (page) => {
    climbs.summaryThrows = true;
    const response = await pagedShardRouteHandler('climbs', page);
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('location')).toBeNull();
    expect(climbs.buildCalls).toBe(0);
  });
});

describe('the index and the climbs shard', () => {
  it('omits disabled climbs intentionally without a store read or degradation', async () => {
    vi.stubEnv('CLIMB_SITEMAPS_ENABLED', '');

    const response = await sitemapIndexRouteHandler();
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(xml).not.toContain('/sitemaps/climbs/');
    expect(response.headers.get('x-sitemap-degraded')).toBeNull();
    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBeNull();
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=3600, stale-while-revalidate=86400');
    expect(climbs.summaryCalls).toBe(0);
    expect(climbs.buildCalls).toBe(0);
  });

  it('lists one <sitemap> per derived page and stamps the summary timestamp', async () => {
    climbs.itemCount = CLIMB_URLS_PER_SHARD + 1;

    const { xml } = await buildSitemapIndexXml();

    expect(xml).toContain('https://www.boardsesh.com/sitemaps/climbs/1.xml.gz');
    expect(xml).toContain('https://www.boardsesh.com/sitemaps/climbs/2.xml.gz');
    expect(xml).not.toContain('/sitemaps/climbs/3.xml.gz');
    expect(xml).toContain(`<lastmod>${LAST_MODIFIED.toISOString()}</lastmod>`);
  });

  it('stamps each page with its own stored <lastmod> when the aggregate has one', async () => {
    // What the URL store bought the index (#4552): one stats update no longer
    // makes all N pages look changed, so Googlebot re-fetches one page, not six.
    climbs.itemCount = CLIMB_URLS_PER_SHARD + 1;
    climbs.pageLastmods = [new Date('2026-02-02T00:00:00.000Z'), new Date('2026-03-03T00:00:00.000Z')];

    const { xml } = await buildSitemapIndexXml();

    expect(xml).toContain('<lastmod>2026-02-02T00:00:00.000Z</lastmod>');
    expect(xml).toContain('<lastmod>2026-03-03T00:00:00.000Z</lastmod>');
    expect(xml).not.toContain(`<lastmod>${LAST_MODIFIED.toISOString()}</lastmod>`);
  });

  it('falls back to the uniform value for pages the aggregate cannot name, and never degrades on it', async () => {
    // A mid-refresh tear can advertise one more page than the aggregate saw, and
    // an empty store answers []. Both stamp the shard-wide value; only a missing
    // SUMMARY may drop the shard.
    climbs.itemCount = CLIMB_URLS_PER_SHARD + 1;
    climbs.pageLastmods = [new Date('2026-02-02T00:00:00.000Z')];

    const withPartialAggregate = await buildSitemapIndexXml();
    expect(withPartialAggregate.xml).toContain('<lastmod>2026-02-02T00:00:00.000Z</lastmod>');
    expect(withPartialAggregate.xml).toContain(`<lastmod>${LAST_MODIFIED.toISOString()}</lastmod>`);
    expect(withPartialAggregate.degradedShards).toEqual([]);

    climbs.pageLastmodsThrow = true;
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const withBrokenAggregate = await buildSitemapIndexXml();
    warnings.mockRestore();

    expect(withBrokenAggregate.xml).toContain('https://www.boardsesh.com/sitemaps/climbs/2.xml.gz');
    // Every page falls back to the shard-wide value — the enhancement fails
    // WITHOUT taking the <lastmod> signal down with it.
    expect(withBrokenAggregate.xml).toContain(`<lastmod>${LAST_MODIFIED.toISOString()}</lastmod>`);
    expect(withBrokenAggregate.xml).not.toContain('<lastmod>2026-02-02T00:00:00.000Z</lastmod>');
    expect(withBrokenAggregate.degradedShards).toEqual([]);
  });

  it('NEVER builds the items to render the index', async () => {
    // The pool-starvation guard (#4461), and the assertion most likely to be
    // quietly broken later: the full grouped item build on every /sitemap.xml hit is the
    // failure this whole summary/build split exists to avoid.
    await buildSitemapIndexXml();

    expect(climbs.buildCalls).toBe(0);
  });

  it('degrades to a partial index when the climbs summary fails, instead of 503ing everything', async () => {
    // A failing climbs summary must not take static, boards and playlists down
    // with it. A partial sitemap beats no sitemap, and Google refetches.
    climbs.summaryThrows = true;

    const { xml, degradedShards } = await buildSitemapIndexXml();

    expect(xml).toContain('<sitemapindex');
    expect(xml).toContain('https://www.boardsesh.com/sitemaps/static.xml');
    expect(xml).toContain('https://www.boardsesh.com/sitemaps/boards.xml');
    expect(xml).toContain('https://www.boardsesh.com/sitemaps/playlists.xml');
    expect(xml).not.toContain('/sitemaps/climbs/');
    expect(degradedShards).toContain('climbs');
  });

  it('degrades the same way when the climbs summary HANGS rather than throwing', async () => {
    // A try/catch only covers a summary that rejects. A stalled one — the
    // saturated-pool case, #4461/#4476 — would otherwise hang the index to the
    // platform timeout, which is a 5xx on all six shards: strictly worse than the
    // 503 ruling 4 was written to prevent.
    climbs.summaryHangs = true;

    const { xml, degradedShards } = await Promise.race([
      buildSitemapIndexXml(),
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('index hung')), 10_000)),
    ]);

    expect(xml).toContain('<sitemapindex');
    expect(xml).toContain('https://www.boardsesh.com/sitemaps/static.xml');
    expect(xml).not.toContain('/sitemaps/climbs/');
    expect(degradedShards).toContain('climbs');
  }, 15_000);

  it('omits the climb pages when there are none, but says so loudly', async () => {
    // Still a 200 — the index degrades rather than 503ing. But a shard that
    // expects URLs and reports zero has lost its whole surface, and dropping
    // every tier-2 URL behind six hours of s-maxage with nothing in the logs is how
    // that goes unnoticed until Search Console reports them removed.
    climbs.itemCount = 0;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { xml, degradedShards } = await buildSitemapIndexXml();

    expect(xml).toContain('/sitemaps/static.xml');
    expect(xml).not.toContain('/sitemaps/climbs/');
    expect(degradedShards).toContain('climbs');
    expect(errors.mock.calls.flat().join(' ')).toContain('expects URLs but its summary reports 0');
    errors.mockRestore();
  });
});

/**
 * `X-Sitemap-Climbs-Source` (#4583).
 *
 * `X-Sitemap-Degraded` answers "did the index publish this shard". It cannot
 * answer "and is the fast path the one serving it", and that second question is
 * the one nobody could answer for the weeks the climbs shard was missing: an
 * empty store still yields a complete, correct sitemap, so every external
 * detector stays green while each page fetch behind it rebuilds the whole
 * ordered list.
 */
describe('the climbs source header', () => {
  it('names the store on a healthy page', async () => {
    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');

    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBe('store');
  });

  it("lets the page's own answer override the summary's", async () => {
    // The exact state the deploy that added `sitemap_climb_urls` was in: a fresh
    // summary row (the older cron kept writing it) over an empty URL table. A
    // header taken from the summary alone would have called that healthy.
    climbs.summarySource = 'store';
    climbs.pageSource = 'live';

    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');

    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBe('live');
  });

  it('falls back to the summary when the page build reports no source', async () => {
    climbs.summarySource = 'live';
    climbs.pageSource = undefined;

    const response = await pagedShardRouteHandler('climbs', '1.xml.gz');

    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBe('live');
  });

  it('names the path on the index too, alongside the degraded header', async () => {
    climbs.summarySource = 'live';

    const response = await sitemapIndexRouteHandler();

    expect(response.status).toBe(200);
    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBe('live');
  });

  it('claims nothing when the summary never settled', async () => {
    // A summary that loses the SHARD_DEADLINE_MS race never said which path it
    // was on. Reporting `live` there would be a measurement nobody took, and
    // `X-Sitemap-Degraded` already covers the case.
    climbs.summaryHangs = true;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await sitemapIndexRouteHandler();

    expect(response.headers.get('x-sitemap-degraded')).toContain('climbs');
    expect(response.headers.get(CLIMB_SOURCE_HEADER)).toBeNull();
    errors.mockRestore();
  }, 15_000);
});

describe('the deferred work stays deferred', () => {
  it('is still tier 2, and the shard body carries no video namespace', async () => {
    // Deliberately NOT a `not.toContain('VideoObject')` on this body: it is a
    // `<urlset>` built from paths and dates, so no change to any source file in
    // this PR could put a JSON-LD type name into it — an assertion that cannot
    // fail. The real VideoObject pin lives in json-ld-payloads.test.tsx, over the
    // payloads that could actually carry one. What a climb shard CAN violate is
    // the video sitemap extension, so pin that. (`TIER_2_MIN_ASCENTS === 10` is
    // pinned in climb-query.test.ts, against the real module rather than a mock.)
    const body = await readGzipXml(await pagedShardRouteHandler('climbs', '1.xml.gz'));

    expect(body).not.toContain('<video:');
    expect(body).not.toContain('xmlns:video');
  });
});
