import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

// `page.tsx` now branches into `./spray-wall-view`, which reaches
// `spray-wall-render-data.server` and its `import 'server-only'`. That module
// throws outside a Server Component, so it is stubbed here the same way the
// spray suites next door stub it.
vi.mock('server-only', () => ({}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
}));

vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: vi.fn(async () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (!options) {
        return key;
      }
      const flat = Object.entries(options)
        .map(([name, option]) => `${name}=${String(option)}`)
        .join(',');
      return `${key}(${flat})`;
    },
    locale: 'en-US',
  })),
}));

type ResolvedBoard = {
  slug: string;
  name: string;
  angle: number;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  isPublic: boolean;
  isUnlisted: boolean;
  gymIsListed?: boolean;
};

function board(overrides: Partial<ResolvedBoard> = {}): ResolvedBoard {
  return {
    slug: 'my-board',
    name: 'Backspace',
    angle: 40,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 7,
    setIds: '1,20',
    isPublic: true,
    isUnlisted: false,
    ...overrides,
  };
}

const resolveBoardBySlug = vi.fn<(slug: string) => Promise<ResolvedBoard | null>>();
const resolveBoardBySlugAsStranger = vi.fn<(slug: string) => Promise<ResolvedBoard | null>>();

vi.mock('@/app/lib/backend-url', () => ({
  getPublicBackendHttpUrl: () => 'https://ws.boardsesh.com',
}));

vi.mock('@/app/lib/board-slug-utils', () => ({
  resolveBoardBySlug,
  resolveBoardBySlugAsStranger,
  boardToRouteParams: vi.fn(() => ({
    board_name: 'kilter',
    layout_id: 1,
    size_id: 7,
    set_ids: [1, 20],
    angle: 40,
  })),
  boardToRouteParamsFromAngleSegment: vi.fn(() => ({
    board_name: 'kilter',
    layout_id: 1,
    size_id: 7,
    set_ids: [1, 20],
    angle: 40,
  })),
}));

vi.mock('@/app/lib/board-image-details', async () => ({
  ...(await vi.importActual<typeof import('@/app/lib/board-image-details')>('@/app/lib/board-image-details')),
  getBoardImageDetailsForBoard: vi.fn(() => ({ board_name: 'kilter', layout_id: 1, size_id: 7, set_ids: [1, 20] })),
}));

vi.mock('@/app/lib/data/list-page-data.server', () => ({
  fetchFrontDoorListPage: vi.fn(async () => ({
    boardDetails: { board_name: 'kilter', layout_id: 1, size_id: 7, set_ids: [1, 20] },
    climbs: [],
    hasMore: false,
    preloadUrls: [],
  })),
}));

vi.mock('@/app/components/climb-front-door/static-list-front-door', () => ({
  default: () => null,
}));

const pageModule = await import('@/app/(site)/b/[board_slug]/[angle]/list/page');

// Every test states the board it wants. A shared `mockResolvedValueOnce` queue
// made each outcome depend on how many times the previous test happened to call
// the resolver, which is what made this file flake.
beforeEach(() => {
  resolveBoardBySlug.mockReset();
  resolveBoardBySlug.mockResolvedValue(board());
  resolveBoardBySlugAsStranger.mockReset();
  resolveBoardBySlugAsStranger.mockImplementation((slug) => resolveBoardBySlug(slug));
});

function generateMetadata(searchParams: Record<string, string> = {}) {
  return pageModule.generateMetadata({
    params: Promise.resolve({ board_slug: 'my-board', angle: '40' }),
    searchParams: Promise.resolve(searchParams as never),
  });
}

function canonicalOf(metadata: Awaited<ReturnType<typeof generateMetadata>>) {
  const canonical = metadata.alternates?.canonical;
  return typeof canonical === 'object' && canonical && 'url' in canonical ? String(canonical.url) : String(canonical);
}

describe('board slug list metadata', () => {
  it('noindexes a public catalogue alias while following links and keeping its canonical', async () => {
    const metadata = await generateMetadata();

    expect(metadata.robots).toEqual({ index: false, follow: true });
    // A1: `/b/{slug}` names a board a user owns, not a climb config. Most
    // configs have no `/b` URL and popular ones have many, so the config-tuple
    // tree is the consolidation target.
    expect(canonicalOf(metadata)).not.toContain('/b/my-board');
    expect(canonicalOf(metadata)).toContain('/kilter/');
    expect(canonicalOf(metadata)).toContain('/40/list');
  });

  it('noindexes pagination-only aliases, carrying the page into the cross-tree canonical', async () => {
    const metadata = await generateMetadata({ page: '2' });

    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(canonicalOf(metadata)).toContain('/40/list?page=2');
    expect(metadata.openGraph?.url).toBe('/b/my-board/40/list?page=2');
  });

  it('noindexes past the last indexable page but keeps that page self-canonical', async () => {
    const metadata = await generateMetadata({ page: '11' });

    expect(metadata.robots).toEqual({ index: false, follow: true });
    // Same doctrine as the config-tuple twin (`resolveListPageIndexation`):
    // `?page=11` is different climbs, so it canonicalises to itself rather than
    // back at page 1 — and its target is noindex too, so no conflicting signal.
    expect(canonicalOf(metadata)).toContain('/40/list?page=11');
  });

  it('noindexes filtered list requests and canonicalises them onto the clean base', async () => {
    const metadata = await generateMetadata({ minGrade: '20' });

    expect(metadata.robots).toEqual({ index: false, follow: true });
    // A filter variant is the same page of content behind a different query, so
    // it consolidates onto the clean base URL (CLAUDE.md's SEO rule) —
    // identically on both trees, which is the point of the shared resolver.
    expect(canonicalOf(metadata)).not.toContain('minGrade');
    expect(canonicalOf(metadata)).not.toContain('/b/my-board');
    expect(canonicalOf(metadata)).toContain('/40/list');
  });

  it('noindexes an unlisted board even with no filter params, but keeps it readable and canonical-free', async () => {
    resolveBoardBySlug.mockResolvedValue(board({ isUnlisted: true }));

    const metadata = await generateMetadata();

    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates).toBeUndefined();
  });

  it('noindexes a private board however it resolved', async () => {
    resolveBoardBySlug.mockResolvedValue(board({ isPublic: false }));

    const metadata = await generateMetadata();

    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates).toBeUndefined();
  });

  it('inherits noindex from an unlisted gym while retaining the board link', async () => {
    resolveBoardBySlug.mockResolvedValue(board({ gymIsListed: false }));
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates).toBeUndefined();
  });

  it('falls back to generic metadata for an unresolvable slug — no name or canonical leak', async () => {
    // `boardBySlug` answers null for a slug that does not exist, and will also
    // answer null for a private board once #4087 masks it.
    resolveBoardBySlug.mockResolvedValue(null);

    const metadata = await generateMetadata();

    expect(metadata.alternates?.canonical).toBeUndefined();
    expect(JSON.stringify(metadata.title)).not.toContain('my-board');
  });
});

describe('board slug list search copy', () => {
  it('names the layout and size in the title and description, like its config-tuple twin', async () => {
    const { getBoardImageDetailsForBoard } = await import('@/app/lib/board-image-details');
    vi.mocked(getBoardImageDetailsForBoard).mockReturnValueOnce({
      board_name: 'kilter',
      layout_id: 1,
      size_id: 7,
      set_ids: [1, 20],
      layout_name: 'Kilter Board Original',
      size_name: '12 x 14',
    } as unknown as ReturnType<typeof getBoardImageDetailsForBoard>);

    const metadata = await generateMetadata();

    expect(metadata.title).toEqual({
      absolute: 'metadata.list.title(boardName=Kilter Board Original 12x14,angle=40) | Boardsesh',
    });
    expect(metadata.description).toBe('metadata.list.description(boardName=Kilter Board Original 12x14,angle=40)');
    // The share preview keeps naming the physical board, not the catalogue config.
    expect(metadata.openGraph?.title).toBe('metadata.list.ogTitle(name=Backspace,angle=40)');
  });
});

function imageUrlOf(metadata: Awaited<ReturnType<typeof generateMetadata>>): string | undefined {
  const images = metadata.openGraph?.images as Array<{ url: string }> | undefined;
  return images?.[0]?.url;
}

describe('board slug list share preview', () => {
  it("points at the backend board card and names the board's own climbs", async () => {
    const metadata = await generateMetadata();

    expect(imageUrlOf(metadata)).toMatch(
      /^https:\/\/ws\.boardsesh\.com\/og\/place\?kind=board&slug=my-board&angle=40&v=[0-9a-f]{12}-[0-9a-z]+$/,
    );
    expect(metadata.openGraph?.title).toBe('metadata.list.ogTitle(name=Backspace,angle=40)');
    expect(metadata.openGraph?.description).toBe('metadata.list.ogDescription');
    expect(metadata.openGraph?.url).toBe('/b/my-board/40/list');
    // The search title still leads with the board type.
    expect(JSON.stringify(metadata.title)).toContain('metadata.list.title');
  });

  it('requests the list angle when it differs from the board default', async () => {
    resolveBoardBySlug.mockResolvedValue(board({ angle: 30 }));
    const metadata = await generateMetadata({ invite: 'secret', minGrade: '20', page: '2' });
    expect(metadata.openGraph?.url).toBe('/b/my-board/40/list');
    expect(imageUrlOf(metadata)).toContain('&angle=40&v=');
    expect(JSON.stringify(metadata)).not.toContain('secret');
  });

  it('gives an Unlisted home board a card: its slug is its link', async () => {
    resolveBoardBySlug.mockResolvedValue(board({ isUnlisted: true }));

    const metadata = await generateMetadata();

    expect(imageUrlOf(metadata)).toContain('/og/place?kind=board&slug=my-board');
    expect(metadata.openGraph?.url).toBeUndefined();
  });

  it('keeps the generic card for a board a stranger cannot open, which the backend would 404', async () => {
    // A signed-in follower can open it; the stranger read cannot.
    resolveBoardBySlug.mockResolvedValue(board({ isPublic: false }));
    resolveBoardBySlugAsStranger.mockResolvedValue(null);

    const metadata = await generateMetadata();

    expect(imageUrlOf(metadata)).toBe('/opengraph-image');
  });

  it('never carries an invite token into the image URL', async () => {
    const metadata = await generateMetadata({ invite: 'secret-invite-token' });

    expect(imageUrlOf(metadata)).not.toContain('secret-invite-token');
    expect(JSON.stringify(metadata)).not.toContain('secret-invite-token');
  });

  it('costs the card, never the metadata, when the stranger read fails', async () => {
    resolveBoardBySlugAsStranger.mockRejectedValue(new Error('backend down'));

    const metadata = await generateMetadata();

    expect(imageUrlOf(metadata)).toBe('/opengraph-image');
    expect(canonicalOf(metadata)).toContain('/40/list');
  });
});

describe('board slug list page — unresolvable board', () => {
  it('propagates a board timeout to the retry boundary', async () => {
    const { notFound } = await import('next/navigation');
    vi.mocked(notFound).mockClear();
    const timeout = new DOMException('expired', 'TimeoutError');
    resolveBoardBySlug.mockRejectedValueOnce(timeout);
    await expect(
      pageModule.default({
        params: Promise.resolve({ board_slug: 'my-board', angle: '40' }),
        searchParams: Promise.resolve({} as never),
      }),
    ).rejects.toBe(timeout);
    expect(notFound).not.toHaveBeenCalled();
  });

  it('404s instead of rendering the list when the slug does not resolve', async () => {
    const { notFound } = await import('next/navigation');
    vi.mocked(notFound).mockClear();
    resolveBoardBySlug.mockResolvedValue(null);

    await pageModule.default({
      params: Promise.resolve({ board_slug: 'my-board', angle: '40' }),
      searchParams: Promise.resolve({} as never),
    });

    expect(notFound).toHaveBeenCalled();
  });
});

describe('board slug list page — ?page bounds', () => {
  async function renderPage(searchParams: Record<string, string>) {
    return pageModule.default({
      params: Promise.resolve({ board_slug: 'my-board', angle: '40' }),
      searchParams: Promise.resolve(searchParams as never),
    });
  }

  it('404s past the hard ceiling without running the query', async () => {
    const { notFound } = await import('next/navigation');
    const { fetchFrontDoorListPage } = await import('@/app/lib/data/list-page-data.server');
    vi.mocked(notFound).mockClear();
    vi.mocked(fetchFrontDoorListPage).mockClear();

    await renderPage({ page: '5000' });

    // Same ceiling as the config-tuple twin: nothing links past page 10, so a
    // page number this deep must not cost a deep OFFSET per guessed URL.
    expect(notFound).toHaveBeenCalled();
    expect(fetchFrontDoorListPage).not.toHaveBeenCalled();
  });

  it('still serves a deep page inside the grace band', async () => {
    const { notFound } = await import('next/navigation');
    const { fetchFrontDoorListPage } = await import('@/app/lib/data/list-page-data.server');
    const { FRONT_DOOR_MAX_PAGE } = await import('@/app/lib/seo/list-page-robots');
    vi.mocked(notFound).mockClear();
    vi.mocked(fetchFrontDoorListPage).mockClear();

    await renderPage({ page: String(FRONT_DOOR_MAX_PAGE) });

    expect(notFound).not.toHaveBeenCalled();
    expect(fetchFrontDoorListPage).toHaveBeenCalledWith(expect.anything(), FRONT_DOOR_MAX_PAGE);
  });
});
