import React from 'react';
import { describe, expect, it, vi } from 'vite-plus/test';
import { renderToString, renderToPipeableStream } from 'react-dom/server';
import { Writable } from 'node:stream';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SimilarClimb } from '@boardsesh/shared-schema';
import climbsEn from '@boardsesh/i18n/locales/en-US/climbs.json';
import { resolveServerTree } from '@/app/lib/__tests__/helpers/resolve-server-tree';
import type {
  FrontDoorHostedVideos,
  FrontDoorRelatedContent,
  FrontDoorSection,
  FrontDoorSimilarClimbs,
} from '@/app/lib/data/front-door-data.server';
import { buildAppHandoffUrl } from '@/app/lib/app-handoff';
import type { BetaLink } from '@/app/lib/beta-video-url';
import type { BoardImageDetails, Climb } from '@/app/lib/types';

/**
 * #4968: the front door has to tell "nobody filmed this" apart from "the
 * backend did not answer in three seconds", and say the true one.
 *
 * Before this suite both read paths degraded to `[]`, so a 3 s deadline on a
 * cold cache rendered "No beta filmed yet." and "No similar climbs on this
 * layout." — factual claims about the climb, published to readers and to Google
 * on an indexed page, 6,922 + 748 times in the 14 days Sentry measured.
 *
 * Three assertions, one per state, because two of them are only meaningful next
 * to the third: an unavailable section must not borrow the empty section's copy,
 * an empty section must keep it, and a loaded section must render content.
 */

vi.mock('server-only', () => ({}));

vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: vi.fn(async () => ({
    t: (key: string, values?: { grade: string; layout: string; angle: number }) =>
      key === 'frontDoor.similar.nearbyHeading' && values
        ? climbsEn.frontDoor.similar.nearbyHeading
            .replace('{{layout}}', values.layout)
            .replace('{{grade}}', values.grade)
            .replace('{{angle}}', String(values.angle))
        : key,
    locale: 'en-US',
  })),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
// The videos' strings ship through a page-scoped provider; here `t` returns keys anyway.
vi.mock('@/app/components/providers/i18n-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

// Every band of the page except the two under test. They pull in client
// islands, posthog and the board renderer, none of which this file asserts.
vi.mock('../front-door-breadcrumb', () => ({ default: () => null }));
vi.mock('../climb-creative-work-json-ld', () => ({ default: () => null }));
vi.mock('../climb-hero-cta', () => ({ default: () => null }));
// The root layout's provider, as a cold server render sees it: no answer yet.
vi.mock('@/app/components/consent/consent-state-provider', () => ({
  useConsent: () => ({ granted: false, snapshot: { record: null }, dialogOpen: false }),
}));
vi.mock('../angle-table', () => ({ default: () => null }));
vi.mock('../about-climb', () => ({ default: () => <p>Climb facts and description</p> }));
vi.mock('@/app/components/climb-detail/climb-view-seo-fragment', () => ({ default: () => <h1>Test Climb</h1> }));
vi.mock('../climb-app-showcase', () => ({ default: () => null }));

vi.mock('@/app/components/board-renderer/util', () => ({
  buildBoardArtLayers: vi.fn(() => ({ backgroundUrls: [], overlayUrl: null })),
  toDarkArtUrl: (url: string) => url,
}));

// Kept real below the fold — the similar-climbs half of the fix is exactly what
// this component does with (and without) a seed, so stubbing it out would leave
// the assertion checking a prop rather than the rendered section.
vi.mock('@/app/components/board-renderer/board-image-layers', () => ({ default: () => null }));
vi.mock('@/app/hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade?: string) => grade, getGradeColor: () => undefined }),
}));
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/app/lib/analytics', () => ({ track: vi.fn(), trackBeforeNavigation: vi.fn() }));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({
    request: () => {
      throw new Error('server render must not reach the network');
    },
  }),
}));

const ClimbFrontDoor = (await import('../climb-front-door')).default;

function makeClimb(): Climb {
  return {
    uuid: 'CLIMB-UNDER-TEST',
    name: 'Test Climb',
    difficulty: 'V5',
    setter_username: 'setter-person',
    quality_average: '4.20',
    ascensionist_count: 12,
    frames: 'p1r12',
    description: null,
  } as unknown as Climb;
}

function makeBoardDetails(): BoardImageDetails {
  return {
    board_name: 'kilter',
    layout_id: 1,
    size_id: 10,
    set_ids: [1, 20],
    layout_name: 'Kilter Board Original',
    size_name: '12 x 12',
    size_description: 'Commercial',
    set_names: ['Bolt Ons', 'Screw Ons'],
    backgroundImagePaths: [],

    boardWidth: 1080,
    boardHeight: 1350,
  } as unknown as BoardImageDetails;
}

function makeBetaLink(): BetaLink {
  return { link: 'https://www.instagram.com/p/abc/', foreignUsername: 'filmer' } as unknown as BetaLink;
}

function makeSimilarClimb(): SimilarClimb {
  return {
    uuid: 'SIMILAR0',
    name: 'Similar Boulder',
    layoutId: 1,
    angle: 40,
    frames: 'p1r14',
    difficultyName: 'V4',
    setterUsername: 'setter',
    qualityAverage: 3,
    ascensionistCount: 7,
    compatibleSizeIds: [10],
  } as unknown as SimilarClimb;
}

async function renderFrontDoor(sections: {
  similarClimbs: FrontDoorSimilarClimbs;
  betaLinks: FrontDoorSection<BetaLink>;
  hostedVideos?: FrontDoorHostedVideos;
}): Promise<string> {
  const related = { hostedVideos: { status: 'loaded', count: 0 }, ...sections } as FrontDoorRelatedContent;
  const element = (
    <ClimbFrontDoor
      climb={makeClimb()}
      boardDetails={makeBoardDetails()}
      angle={40}
      canonicalAngle={40}
      angleStats={[]}
      relatedContent={Promise.resolve(related)}
      handoffPath="/kilter/1/10/1,20/40/view/CLIMB-UNDER-TEST"
      tree="config-tuple"
    />
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToString(
    <QueryClientProvider client={queryClient}>{await resolveServerTree(element)}</QueryClientProvider>,
  );
}

describe('front-door sections whose backend read timed out', () => {
  it('says beta did not load instead of claiming nobody has filmed it', async () => {
    const html = await renderFrontDoor({
      similarClimbs: { status: 'loaded', items: [] },
      betaLinks: { status: 'unavailable' },
    });

    expect(html).toContain('frontDoor.beta.unavailable');
    expect(html).not.toContain('frontDoor.beta.empty');
  });

  it('says similar climbs did not load instead of claiming the layout has none', async () => {
    const html = await renderFrontDoor({
      similarClimbs: { status: 'unavailable' },
      betaLinks: { status: 'loaded', items: [] },
      hostedVideos: { status: 'loaded', count: 0 },
    });

    expect(html).toContain('frontDoor.similar.unavailable');
    expect(html).not.toContain('similarClimbs.emptyOnLayout');
    // Prose, not a spinner: this page is indexed, and a crawler reads the
    // loading state as the section's final content.
    expect(html).not.toContain('MuiCircularProgress');
  });

  it('still says the sections are empty when the backend actually answered', async () => {
    const html = await renderFrontDoor({
      similarClimbs: { status: 'loaded', items: [] },
      betaLinks: { status: 'loaded', items: [] },
      hostedVideos: { status: 'loaded', count: 0 },
    });

    expect(html).toContain('frontDoor.beta.empty');
    expect(html).toContain('similarClimbs.emptyOnLayout');
    expect(html).not.toContain('frontDoor.beta.unavailable');
    expect(html).not.toContain('frontDoor.similar.unavailable');
  });

  it('renders the content when the backend answered with rows', async () => {
    const html = await renderFrontDoor({
      similarClimbs: { status: 'loaded', items: [makeSimilarClimb()] },
      betaLinks: { status: 'loaded', items: [makeBetaLink()] },
    });

    expect(html).toContain('/view/similar-boulder-SIMILAR0');
    expect(html).not.toContain('frontDoor.beta.empty');
    expect(html).not.toContain('frontDoor.beta.unavailable');
    expect(html).not.toContain('frontDoor.similar.unavailable');
  });

  describe('videos posted to Boardsesh', () => {
    const appLink = `href="${buildAppHandoffUrl('/kilter/1/10/1,20/40/view/CLIMB-UNDER-TEST')}"`;
    const render = (hostedVideos: FrontDoorHostedVideos, items = [] as BetaLink[]) =>
      renderFrontDoor({
        similarClimbs: { status: 'loaded', items: [] },
        betaLinks: { status: 'loaded', items },
        hostedVideos,
      });

    it.each([1, 3])('server-renders a heading, a closed Watch button and one app link for %i videos', async (count) => {
      const html = await render({ status: 'loaded', count });

      expect(html).toContain('data-climb-section="hosted-videos"');
      expect(html).toContain('videos.heading');
      expect(html).toContain('videos.watch');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('videos.openInApp');
      expect(html.split(appLink)).toHaveLength(2);
      expect(html).not.toContain('frontDoor.beta.empty');
      // Every video link is signed, so the shared HTML carries none: no player, cover, id or schema.
      expect(html).not.toContain('<video');
      expect(html).not.toContain('<img');
      expect(html).not.toContain('VideoObject');
      expect(html).not.toMatch(/poster|\.mp4|\.m3u8|sig=/i);
    });

    it('keeps the Instagram links and adds the videos above them', async () => {
      const html = await render({ status: 'loaded', count: 2 }, [makeBetaLink()]);

      expect(html).toContain('videos.watch');
      expect(html).toContain('instagram.com');
      expect(html.indexOf('videos.watch')).toBeLessThan(html.indexOf('instagram.com'));
    });

    it('says nobody filmed it only when the links and the video count both answered empty', async () => {
      const html = await render({ status: 'loaded', count: 0 });

      expect(html).not.toContain('data-climb-section="hosted-videos"');
      expect(html).not.toContain('videos.watch');
      expect(html).toContain('frontDoor.beta.empty');
    });

    it('says the beta did not load, not that nobody filmed it, when the video count did not load', async () => {
      const html = await render({ status: 'unavailable' });

      expect(html).not.toContain('data-climb-section="hosted-videos"');
      expect(html).toContain('frontDoor.beta.unavailable');
      expect(html).not.toContain('frontDoor.beta.empty');
    });

    it('keeps the links of a climb whose video count did not load, under the plain heading', async () => {
      const html = await render({ status: 'unavailable' }, [makeBetaLink()]);

      expect(html).toContain('instagram.com');
      expect(html).not.toContain('frontDoor.beta.unavailable');
      expect(html).not.toContain('frontDoor.beta.headingCount');
    });

    it('counts the links in the heading only when they are all the beta there is', async () => {
      const both = await render({ status: 'loaded', count: 3 }, [makeBetaLink()]);
      expect(both).not.toContain('frontDoor.beta.headingCount');
      expect(both).toContain('frontDoor.beta.heading');

      const linksOnly = await render({ status: 'loaded', count: 0 }, [makeBetaLink()]);
      expect(linksOnly).toContain('frontDoor.beta.headingCount');
    });
  });

  it('server-renders nearby-grade links under their own heading when shared holds have no matches', async () => {
    const nearbyClimb = { ...makeSimilarClimb(), uuid: 'NEARBY0', name: 'Nearby Boulder', difficultyName: '7a/V6' };
    const html = await renderFrontDoor({
      similarClimbs: {
        status: 'loaded',
        items: [],
        nearby: { status: 'loaded', grade: '7a+/V7', items: [nearbyClimb] },
      },
      betaLinks: { status: 'loaded', items: [] },
      hostedVideos: { status: 'loaded', count: 0 },
    });

    expect(html).toContain('More Kilter Board Original climbs around V7 (7a+) at 40°');
    expect(html).toContain('href="/kilter/original/12x12-square/screw_bolt/40/view/nearby-boulder-NEARBY0"');
    expect(html).not.toContain('frontDoor.similar.heading');
    expect(html).not.toContain('similarClimbs.emptyOnLayout');
  });

  it('shows an unavailable fallback without claiming an empty layout', async () => {
    const html = await renderFrontDoor({
      similarClimbs: { status: 'loaded', items: [], nearby: { status: 'unavailable', grade: '7a+/V7' } },
      betaLinks: { status: 'loaded', items: [] },
      hostedVideos: { status: 'loaded', count: 0 },
    });

    expect(html).toContain('frontDoor.similar.nearbyUnavailable');
    expect(html).not.toContain('similarClimbs.emptyOnLayout');
  });
});

describe('supplementary server streaming', () => {
  it('flushes the climb while related content is pending, then streams crawlable links', async () => {
    let resolveRelated!: (content: FrontDoorRelatedContent) => void;
    const relatedContent = new Promise<FrontDoorRelatedContent>((resolve) => {
      resolveRelated = resolve;
    });
    const chunks: string[] = [];
    const failures: unknown[] = [];
    let resolveShell!: () => void;
    const shell = new Promise<void>((resolve) => {
      resolveShell = resolve;
    });
    let resolveFinished!: () => void;
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(String(chunk));
        callback();
      },
      final(callback) {
        resolveFinished();
        callback();
      },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const element = (
      <ClimbFrontDoor
        climb={makeClimb()}
        boardDetails={makeBoardDetails()}
        angle={40}
        canonicalAngle={40}
        angleStats={[]}
        relatedContent={relatedContent}
        handoffPath="/example"
        tree="config-tuple"
      />
    );
    const stream = renderToPipeableStream(<QueryClientProvider client={queryClient}>{element}</QueryClientProvider>, {
      onShellReady() {
        stream.pipe(destination);
        resolveShell();
      },
      onError(error) {
        failures.push(error);
      },
    });
    try {
      await Promise.race([
        shell,
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => reject(new Error('main content waited for supplementary read')), 500);
        }),
      ]);
      const firstChunks = chunks.join('');
      expect(firstChunks).toContain('<h1>Test Climb</h1>');
      expect(firstChunks).toContain('Climb facts and description');
      expect(firstChunks).toContain('frontDoor.loading');
      expect(firstChunks).toContain('data-climb-section="beta" aria-busy="true"');
      expect(firstChunks).toContain('data-climb-section="similar" aria-busy="true"');
      expect(firstChunks).not.toContain('Similar Boulder');
      resolveRelated({
        similarClimbs: { status: 'loaded', items: [makeSimilarClimb()] },
        betaLinks: { status: 'loaded', items: [makeBetaLink()] },
        hostedVideos: { status: 'loaded', count: 0 },
      });
      await finished;
      const fullHtml = chunks.join('');
      expect(fullHtml).toContain('/view/similar-boulder-SIMILAR0');
      expect(fullHtml).toContain('https://www.instagram.com/p/abc/');
      expect(fullHtml).toContain('data-climb-section="beta" aria-busy="false"');
      expect(fullHtml).toContain('data-climb-section="similar" aria-busy="false"');
      expect(failures).toEqual([]);
    } finally {
      resolveRelated({
        similarClimbs: { status: 'loaded', items: [] },
        betaLinks: { status: 'loaded', items: [] },
        hostedVideos: { status: 'loaded', count: 0 },
      });
      stream.abort();
      destination.destroy();
      queryClient.clear();
    }
  });
});
