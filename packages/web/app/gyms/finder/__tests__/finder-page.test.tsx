import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import type { DirectoryQuery } from '../../directory-facets';
import type { GymFinderPageInput } from '../finder-page';

vi.mock('server-only', () => ({}));
const getServerTranslation = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/i18n/server', () => ({ getServerTranslation, loadServerResources: vi.fn() }));
vi.mock('@/app/lib/gym-funnel-analytics', () => ({ trackGymFunnelEvent: vi.fn() }));

const { renderGymFinderPage } = await import('../finder-page');
const { isHomeWallListing, newlyListedRow } = await import('../newly-listed-model');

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
  it('server-renders the h1, the lead and a crawlable newly listed list', async () => {
    const markup = JSON.stringify(await renderGymFinderPage(input()));

    expect(markup).toContain('"title":"Climbing gyms with training boards"');
    expect(markup).toContain('Newly listed gyms');
    expect(markup).toContain('"href":"/gym/eustonwall"');
    expect(markup).toContain('EustonWall Climbing Centre');
  });

  it('heads the list with the result count once a search is on the URL', async () => {
    const searched = input({ query: { ...baseQuery, query: 'Euston' } });

    const markup = JSON.stringify(await renderGymFinderPage(searched));
    expect(markup).not.toContain('Newly listed gyms');
  });

  it('leaves home walls out of the list', async () => {
    const homeWall = gym({
      uuid: 'gym-2',
      slug: 'garage',
      name: 'Garage wall',
      address: null,
      listingState: 'CLIMBER_LISTED',
      boardSummaries: [{ boardType: 'kilter', angle: 40 }],
    } as Partial<GymDirectoryCard>);

    const markup = JSON.stringify(await renderGymFinderPage(input({ gyms: [gym(), homeWall] })));
    expect(markup).not.toContain('Garage wall');
  });

  it('keeps the cross links and the store buttons', async () => {
    const markup = JSON.stringify(await renderGymFinderPage(input({ facet: 'kilter' })));

    expect(markup).toContain('"placement":"gyms-directory"');
    expect(markup).toContain('"href":"/gyms/tension"');
    expect(markup).toContain('"href":"/gyms/moonboard"');
  });
});

describe('newlyListedRow', () => {
  it('names the brands only, in catalogue order, and says who runs it', () => {
    const row = newlyListedRow(gym(), { runByGym: 'Run by the gym' });

    expect(row.lines).toEqual(['Kilter · Tension']);
    expect(row.letters).toBe('KT');
    expect(row.footer).toContain('Run by the gym');
    expect(row.href).toBe('/gym/eustonwall');
    // No angle, layout or size: this query cannot say whether a setup is confirmed.
    expect(JSON.stringify(row)).not.toContain('40');
  });

  it('treats a climber-listed one-board pin with no address as a home wall', () => {
    expect(
      isHomeWallListing({
        listingState: 'CLIMBER_LISTED',
        address: null,
        boardSummaries: [{ boardType: 'kilter' }],
      } as never),
    ).toBe(true);
    expect(
      isHomeWallListing({
        listingState: 'RUN_BY_GYM',
        address: null,
        boardSummaries: [{ boardType: 'kilter' }],
      } as never),
    ).toBe(false);
  });
});
