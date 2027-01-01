import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import React from 'react';
import type { Gym } from '@boardsesh/shared-schema';

// The join between `GymPage` and its two new parts: "New here?" sits above the
// board list and gets the rows the picks read returned, and "Open in Boardsesh"
// sits with the store badges, carrying the gym and the scan. The parts' own rules
// are in gym-page-picks.test.tsx and gym-open-in-app.test.tsx.

vi.mock('server-only', () => ({}));
vi.mock('@/app/lib/auth/admitted-session.server', () => ({ getAdmittedServerSession: vi.fn(async () => null) }));
vi.mock('@/app/lib/server-board-discovery', () => ({ getBoardDiscovery: vi.fn(async () => []) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  permanentRedirect: () => {
    throw new Error('permanentRedirect');
  },
}));
vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: vi.fn(async () => ({ t: (key: string) => key, locale: 'en-US' })),
}));
vi.mock('@/app/lib/i18n/get-locale', () => ({ getLocale: vi.fn(async () => 'en-US') }));
vi.mock('@/app/lib/auth/server-auth', () => ({ getServerAuthToken: vi.fn(async () => undefined) }));
vi.mock('@/app/lib/analytics', () => ({ track: vi.fn() }));

const executeAuthenticatedGraphQL = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/graphql/server-graphql', () => ({ executeAuthenticatedGraphQL }));
// Signed-out gym page reads go through the shared data cache; route them to the same mock.
vi.mock('@/app/lib/graphql/server-cached-client', () => ({
  createCachedGraphQLQuery: (document: unknown) => async (variables?: unknown) =>
    executeAuthenticatedGraphQL(document, variables, undefined),
}));

const GymPage = (await import('@/app/(public-entity)/gym/[gym_slug]/page')).default;
const GymPagePicks = (await import('../gym-page-picks')).default;
const GymOpenInApp = (await import('../gym-open-in-app')).default;

const kilterBoard = { uuid: 'board-kilter', slug: 'kilter-wall', name: 'Kilter', boardType: 'kilter', angle: 40 };
const pickRow = {
  position: 0,
  isVisibleToClimbers: true,
  shownToViewer: true,
  board: { uuid: 'board-kilter', name: 'Kilter', boardType: 'kilter' },
  playlist: { uuid: 'list-1', name: 'Warm-ups', boardType: 'kilter', climbCount: 12, gradeSummary: null },
};

function respondWith(slug: string, picks: 'ok' | 'fail'): void {
  executeAuthenticatedGraphQL.mockImplementation(async (document: unknown) => {
    const text = String(document);
    if (text.includes('gymPicks')) {
      if (picks === 'fail') {
        // What a tripped `gymPicks` limit looks like to graphql-request.
        throw Object.assign(new Error('Rate limit exceeded'), {
          response: { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATE_LIMITED' } }] },
        });
      }
      return { gymPicks: [pickRow] };
    }
    if (text.includes('gymBoards')) {
      return { gymBoards: [kilterBoard] };
    }
    if (text.includes('gymBySlug')) {
      return { gymBySlug: { uuid: `uuid-${slug}`, slug, name: 'Boulderwelt', isPublic: true, canEdit: false } as Gym };
    }
    return {};
  });
}

/** Elements and strings in document order, without mounting the tree. */
function flatten(
  node: React.ReactNode,
  out: Array<React.ReactElement | string> = [],
): Array<React.ReactElement | string> {
  if (typeof node === 'string') {
    out.push(node);
  } else if (Array.isArray(node)) {
    node.forEach((child) => flatten(child, out));
  } else if (React.isValidElement(node)) {
    out.push(node);
    flatten((node.props as { children?: React.ReactNode }).children, out);
  }
  return out;
}

// `fetchGymBySlug` is wrapped in React's `cache()`, so each test uses its own slug.
const renderPage = async (slug: string, searchParams: Record<string, string> = {}) =>
  flatten(await GymPage({ params: Promise.resolve({ gym_slug: slug }), searchParams: Promise.resolve(searchParams) }));

beforeEach(() => {
  executeAuthenticatedGraphQL.mockReset();
});

describe('gym page picks and open-in-app', () => {
  it('puts New here? above the board list with the rows the read returned', async () => {
    respondWith('picks-ok', 'ok');
    const nodes = await renderPage('picks-ok');

    const picksIndex = nodes.findIndex((node) => typeof node !== 'string' && node.type === GymPagePicks);
    expect(picksIndex).toBeGreaterThan(-1);
    expect(picksIndex).toBeLessThan(nodes.indexOf('gymPage.boardsHeading'));
    const picks = nodes[picksIndex] as React.ReactElement<React.ComponentProps<typeof GymPagePicks>>;
    expect(picks.props.rows).toEqual([pickRow]);
    expect(picks.props.visibleBoardUuids).toEqual(['board-kilter']);
  });

  it('keeps the rest of the page when the picks read is rate limited', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    respondWith('picks-fail', 'fail');
    const nodes = await renderPage('picks-fail');

    const picks = nodes.find((node) => typeof node !== 'string' && node.type === GymPagePicks) as
      | React.ReactElement<React.ComponentProps<typeof GymPagePicks>>
      | undefined;
    expect(picks?.props.rows).toEqual([]);
    expect(nodes).toContain('gymPage.boardsHeading');
    expect(nodes).toContain('gymPage.install.heading');
    consoleError.mockRestore();
  });

  it('gives Open in Boardsesh the gym, its board types and the scan', async () => {
    respondWith('open-in-app', 'ok');
    const nodes = await renderPage('open-in-app', { src: 'qr', medium: 'poster' });

    const button = nodes.find((node) => typeof node !== 'string' && node.type === GymOpenInApp) as
      | React.ReactElement<React.ComponentProps<typeof GymOpenInApp>>
      | undefined;
    expect(button?.props).toMatchObject({
      gymUuid: 'uuid-open-in-app',
      gymSlug: 'open-in-app',
      qrMedium: 'poster',
      boardTypes: ['kilter'],
    });
    expect(nodes.indexOf(button as React.ReactElement)).toBeGreaterThan(nodes.indexOf('gymPage.install.heading'));
    // The line for someone without the app sits between the badges and this link.
    const newToApp = nodes.indexOf('gymPage.install.newToApp');
    expect(newToApp).toBeGreaterThan(nodes.indexOf('gymPage.install.heading'));
    expect(newToApp).toBeLessThan(nodes.indexOf(button as React.ReactElement));
  });
});
