// @vitest-environment node
// The server's view: no `window`, so a `dynamic(..., { ssr: false })` island
// bails out here as it does in Next, and the assertions below catch it.
import React from 'react';
import { Writable } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import type { DirectoryQuery } from '../../directory-facets';
import type { GymFinderPageInput } from '../finder-page';

vi.mock('server-only', () => ({}));
const getServerTranslation = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/i18n/server', () => ({ getServerTranslation, loadServerResources: vi.fn() }));
vi.mock('@/app/lib/gym-funnel-analytics', () => ({ trackGymFunnelEvent: vi.fn() }));
vi.mock('@/app/lib/backend-url', () => ({ getPublicBackendHttpUrl: () => 'https://ws.boardsesh.com' }));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
// The provider only hands catalogs to client components; the mock above already does.
vi.mock('@/app/components/providers/i18n-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
// Next's build swaps `next/dynamic` for the App Router version; vitest would load the Pages one.
vi.mock('next/dynamic', async () => ({ ...(await import('next/dist/shared/lib/app-dynamic')) }));
// The footer has its own SSR test and needs the consent provider the layout mounts.
vi.mock('@/app/components/site-chrome/site-footer', () => ({ default: () => null }));
// A signed-in visitor with a token, and a backend that would answer with their
// gyms: the real `useOwnGyms` runs, so the HTML shows what reaches the edge.
const viewer = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useBrowserSession: () => ({ status: 'authenticated', data: { user: { id: 'user-1' } } }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: 'token-1', isLoading: false, error: null }),
}));
vi.mock('@/app/lib/graphql/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/lib/graphql/client')>()),
  createGraphQLHttpClient: () => ({ request: viewer.request }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/gyms',
  useSearchParams: () => new URLSearchParams(),
}));

const { renderGymFinderPage } = await import('../finder-page');
const { directoryFinderGym, isHomeWallListing } = await import('../newly-listed-model');

/**
 * The HTML a crawler gets: every Suspense boundary and lazy import settled
 * (`onAllReady`), so a client island that drops its children on the server
 * fails here rather than in Search Console.
 */
function renderHtml(element: React.ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk.toString('utf8'));
        callback();
      },
      final(callback) {
        resolve(chunks.join(''));
        callback();
      },
    });
    // The application document mounts React Query above every page.
    const withClient = <QueryClientProvider client={new QueryClient()}>{element}</QueryClientProvider>;
    const { pipe } = renderToPipeableStream(withClient, { onAllReady: () => pipe(sink), onError: reject });
  });
}

const gym = (overrides: Partial<GymDirectoryCard> = {}): GymDirectoryCard =>
  ({
    uuid: 'gym-1',
    slug: 'eustonwall',
    name: 'EustonWall Climbing Centre',
    address: '1 Regents Place, London, NW1 3BT, United Kingdom',
    latitude: 51.52,
    longitude: -0.14,
    isClaimed: true,
    listingState: 'RUN_BY_GYM',
    boardSummaries: [
      { boardType: 'tension', angle: 40 },
      { boardType: 'kilter', angle: 40 },
    ],
    ...overrides,
  }) as unknown as GymDirectoryCard;

const baseQuery: DirectoryQuery = {
  query: '',
  boardTypes: [],
  latitude: null,
  longitude: null,
  radiusKm: null,
  page: 1,
};

const input = (overrides: Partial<GymFinderPageInput> = {}): GymFinderPageInput => ({
  facet: 'all',
  query: baseQuery,
  locale: 'en-US',
  gyms: [gym()],
  totalCount: 1,
  facetCounts: { all: 10, kilter: 4, moonboard: 5, tension: 1 },
  storeButtonLabels: {
    ios: 'Download on the App Store',
    android: 'Get it on Google Play',
    update: 'Update',
    locale: 'en-US',
  },
  claimSearchHref: '/gyms?claim=1#gym-directory-search',
  viewerState: 'signed-out',
  visibilityFlags: {},
  ...overrides,
});

beforeEach(() => {
  getServerTranslation.mockImplementation(async (namespace: string = 'gyms') => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: {},
    locale: 'en-US',
  }));
});

describe('renderGymFinderPage', () => {
  it('puts the h1, the board chips and real gym links in the server HTML', async () => {
    const html = await renderHtml(await renderGymFinderPage(input()));

    expect(html).toMatch(/<h1[^>]*>Climbing gyms with training boards<\/h1>/);
    expect(html).toContain('Newly listed gyms');
    expect(html).toMatch(/<a[^>]+href="\/gym\/eustonwall"/);
    expect(html).toContain('EustonWall Climbing Centre');
    for (const facet of ['/gyms/kilter', '/gyms/tension', '/gyms/moonboard']) {
      expect(html).toContain(`href="${facet}"`);
    }
  });

  it('renders the chip row on the server: Filters, the three boards as links, none picked', async () => {
    const html = await renderHtml(await renderGymFinderPage(input()));

    expect(html).toMatch(/<nav[^>]*aria-label="Board"/);
    expect(html).toMatch(/>Filters</);
    expect(html).toMatch(
      /<a[^>]+aria-pressed="false"[^>]+href="\/gyms\/kilter"|<a[^>]+href="\/gyms\/kilter"[^>]+aria-pressed="false"/,
    );
  });

  it('never puts a signed-in visitor’s own gyms in the shared HTML', async () => {
    viewer.request.mockResolvedValue({
      myGyms: {
        gyms: [
          {
            slug: 'secret-garage',
            name: 'Secret Garage Wall',
            latitude: 51.5,
            longitude: -0.1,
            isPublic: true,
            isListed: true,
            boardTypes: ['kilter'],
          },
        ],
        totalCount: 1,
        hasMore: false,
      },
    });

    const html = await renderHtml(await renderGymFinderPage(input()));

    expect(html).not.toContain('Secret Garage Wall');
    expect(html).not.toContain('secret-garage');
    // The read waits for the browser: the server render never asks.
    expect(viewer.request).not.toHaveBeenCalled();
  });

  it('marks the page’s own board chip as picked, linking back to all gyms', async () => {
    const html = await renderHtml(
      await renderGymFinderPage(input({ facet: 'kilter', query: { ...baseQuery, boardTypes: ['kilter'] } })),
    );

    expect(html).toMatch(/<h1[^>]*>Gyms with a Kilter board<\/h1>/);
    expect(html).toMatch(/>Filters · 1</);
    const kilterChip = html.match(/<a[^>]*aria-pressed="true"[^>]*>/)?.[0] ?? '';
    expect(kilterChip).toContain('href="/gyms"');
  });

  it('draws a newly listed gym in the panel row format, one line per board', async () => {
    const html = await renderHtml(await renderGymFinderPage(input()));

    expect(html).toContain('Kilter · setup not confirmed');
    expect(html).toContain('Tension · setup not confirmed');
    expect(html).toContain('Run by the gym');
    // No angle: this query cannot say whether a setup is confirmed.
    expect(html).not.toMatch(/40\s*°/);
  });

  it('heads the list with the result count once a search is on the URL', async () => {
    const searched = input({ query: { ...baseQuery, query: 'Euston' } });

    const html = await renderHtml(await renderGymFinderPage(searched));
    expect(html).not.toContain('Newly listed gyms');
  });

  it('leaves home walls out of the list', async () => {
    const homeWall = gym({
      uuid: 'gym-2',
      slug: 'garage',
      name: 'Garage wall',
      address: null,
      listingState: 'CLIMBER_LISTED',
      boardCount: 1,
      boardSummaries: [{ boardType: 'kilter', angle: 40 }],
    } as Partial<GymDirectoryCard>);

    const html = await renderHtml(await renderGymFinderPage(input({ gyms: [gym(), homeWall] })));
    expect(html).not.toContain('Garage wall');
    expect(html).toContain('EustonWall Climbing Centre');
  });

  it('keeps the cross links and the store buttons', async () => {
    const html = await renderHtml(await renderGymFinderPage(input({ facet: 'kilter' })));

    expect(html).toContain('href="/gyms/tension"');
    expect(html).toContain('href="/gyms/moonboard"');
    expect(html).toMatch(/href="https:\/\/apps\.apple\.com[^"]*"/);
  });
});

describe('directoryFinderGym', () => {
  it('lists each board type once, in catalogue order, with no setup', () => {
    const finderGym = directoryFinderGym(gym());

    expect(finderGym.boardTypes).toEqual(['kilter', 'tension']);
    expect(finderGym.boards.every((board) => !board.confirmed && board.fixedAngle === null)).toBe(true);
    expect(finderGym.runByGym).toBe(true);
  });

  it('keeps a logo this backend serves and drops a third-party one', () => {
    expect(directoryFinderGym(gym({ logoUrl: '/static/gym-logos/euston.webp' })).logoPath).toBe(
      '/static/gym-logos/euston.webp',
    );
    expect(directoryFinderGym(gym({ logoUrl: 'https://example.com/logo.png' })).logoPath).toBeNull();
  });
});

describe('isHomeWallListing', () => {
  const climberListed = { listingState: 'CLIMBER_LISTED', address: 'Paris' } as const;

  it('follows the snapshot rule: climber listed, no placeable address, one listed board', () => {
    expect(isHomeWallListing({ ...climberListed, boardCount: 1 })).toBe(true);
    expect(isHomeWallListing({ ...climberListed, boardCount: 2 })).toBe(false);
    expect(isHomeWallListing({ ...climberListed, address: '12 Rue Oberkampf', boardCount: 1 })).toBe(false);
    expect(isHomeWallListing({ listingState: 'RUN_BY_GYM', address: null, boardCount: 1 })).toBe(false);
  });

  it('counts boards, not type-and-angle pairs: two Kilters at 40° are two boards', () => {
    const twoKilters = gym({
      ...climberListed,
      boardCount: 2,
      boardSummaries: [{ boardType: 'kilter', angle: 40 }],
    } as Partial<GymDirectoryCard>);
    expect(isHomeWallListing(twoKilters)).toBe(false);
  });

  it('hides an unplaceable climber listing when an older backend sends no count', () => {
    expect(isHomeWallListing({ ...climberListed, boardCount: undefined })).toBe(true);
  });
});
