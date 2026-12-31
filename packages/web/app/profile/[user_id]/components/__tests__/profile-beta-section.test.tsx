import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createTestQueryClient } from '@/app/test-utils/test-providers';
import type { RecentBetaLinkRow } from '@/app/lib/server-recent-beta-links';
import type { BetaLink } from '@/app/lib/api-wrappers/sync-api-types';
import { dedupeBetaLinks } from '@boardsesh/shared-schema';

const mockRequest = vi.fn();
const boardseshBetaListSpy = vi.fn();

const viewer = vi.hoisted(() => ({ status: 'authenticated', token: 'viewer-token' as string | null }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useBrowserSession: () => ({ status: viewer.status }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: viewer.token }) }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({ request: mockRequest }),
}));

vi.mock('@boardsesh/graphql/operations/beta-links', () => ({
  GET_USER_BETA_LINKS: 'GET_USER_BETA_LINKS',
}));

vi.mock('@/app/lib/beta-video-url', () => ({
  mapBetaLinkRow: (row: { link: string; climbUuid: string; angle: number | null; foreignUsername: string | null }) =>
    ({
      link: row.link,
      climb_uuid: row.climbUuid,
      foreign_username: row.foreignUsername,
      angle: row.angle,
      thumbnail: null,
      is_listed: false,
      created_at: '',
    }) as BetaLink,
}));

vi.mock('@/app/components/beta-videos/boardsesh-beta-list', () => ({
  default: (props: {
    links: BetaLink[];
    isLoading: boolean;
    source: string;
    getClimbName?: (link: BetaLink) => string | null | undefined;
  }) => {
    boardseshBetaListSpy(props);
    return (
      <div data-testid="boardsesh-beta-list">
        {dedupeBetaLinks(props.links).map((link) => (
          <div key={link.link} data-testid="beta-list-item">
            {link.link}::{props.getClimbName?.(link) ?? 'no-name'}
          </div>
        ))}
      </div>
    );
  },
}));

import ProfileBetaSection from '../profile-beta-section';

function makeRow(overrides: {
  link: string;
  climbUuid?: string;
  climbName?: string | null;
  layoutId?: number | null;
  angle?: number | null;
  foreignUsername?: string | null;
}): RecentBetaLinkRow {
  return {
    climbName: overrides.climbName ?? null,
    boardType: 'kilter',
    layoutId: overrides.layoutId ?? null,
    betaLink: {
      climbUuid: overrides.climbUuid ?? 'climb-uuid-1',
      link: overrides.link,
      foreignUsername: overrides.foreignUsername ?? null,
      angle: overrides.angle ?? null,
      thumbnail: null,
      isListed: true,
      createdAt: null,
      tickUuid: null,
      boardId: null,
    },
  };
}

function renderSection(rows: RecentBetaLinkRow[], userId = 'user-1') {
  mockRequest.mockResolvedValue({ userBetaLinks: rows });
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ProfileBetaSection userId={userId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  viewer.status = 'authenticated';
  viewer.token = 'viewer-token';
  mockRequest.mockReset();
  boardseshBetaListSpy.mockReset();
});

describe('ProfileBetaSection', () => {
  it.each(['authenticated', 'unauthenticated'])('waits for the %s viewer before refreshing beta', async (status) => {
    const client = createTestQueryClient();
    const section = () => (
      <QueryClientProvider client={client}>
        <ProfileBetaSection userId="user-1" />
      </QueryClientProvider>
    );
    mockRequest.mockResolvedValue({ userBetaLinks: [] });
    viewer.token = null;
    viewer.status = 'loading';
    const { rerender } = render(section());
    expect(mockRequest).not.toHaveBeenCalled();
    viewer.status = status;
    if (status === 'authenticated') {
      rerender(section());
      expect(mockRequest).not.toHaveBeenCalled();
      viewer.token = 'viewer-token';
    }
    rerender(section());
    await waitFor(() => expect(mockRequest).toHaveBeenCalledOnce());
  });

  it('waits for a fresh restricted-profile decision even with cached follower and public links', async () => {
    const client = createTestQueryClient();
    for (const restricted of [true, false]) {
      client.setQueryData(
        ['userBetaLinks', 'user-1', null, restricted],
        [makeRow({ link: 'https://example.org/stale' })],
      );
    }
    mockRequest.mockResolvedValue({ userBetaLinks: [] });
    render(
      <QueryClientProvider client={client}>
        <ProfileBetaSection userId="user-1" restrictedProfile />
      </QueryClientProvider>,
    );
    expect(boardseshBetaListSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(mockRequest).toHaveBeenCalledOnce();
    expect(boardseshBetaListSpy).not.toHaveBeenCalled();
  });

  it('renders nothing when the user has no beta rows', () => {
    const { container } = renderSection([]);
    expect(container.firstChild).toBeNull();
    expect(boardseshBetaListSpy).not.toHaveBeenCalled();
  });

  it('maps rows into BetaLink shapes and tags analytics with source=profile', async () => {
    const rows = [
      makeRow({ link: 'https://instagram.com/p/aaa', climbUuid: 'c1', climbName: 'Crimpy Mantle' }),
      makeRow({ link: 'https://www.tiktok.com/@u/video/123', climbUuid: 'c2', climbName: null }),
    ];

    renderSection(rows);

    await waitFor(() => expect(boardseshBetaListSpy).toHaveBeenCalledTimes(1));
    const props = boardseshBetaListSpy.mock.calls[0][0] as {
      links: BetaLink[];
      isLoading: boolean;
      source: string;
      getClimbName?: (link: BetaLink) => string | null | undefined;
    };
    expect(props.links).toHaveLength(2);
    expect(props.links[0].link).toBe('https://instagram.com/p/aaa');
    expect(props.isLoading).toBe(false);
    // Profile slider tags analytics as `profile`, not `home` — that's how we
    // measure CTR per surface.
    expect(props.source).toBe('profile');
    expect(props.getClimbName?.(props.links[0])).toBe('Crimpy Mantle');
    expect(props.getClimbName?.(props.links[1])).toBeNull();
  });

  it('requests beta from the browser using the current viewer', async () => {
    renderSection([makeRow({ link: 'https://instagram.com/p/aaa', climbName: 'Boulder X' })]);

    await waitFor(() => {
      expect(screen.getByTestId('boardsesh-beta-list')).toBeTruthy();
    });
    expect(mockRequest).toHaveBeenCalledOnce();
  });

  it('keeps the first climb label and destination when legacy rows repeat a post', async () => {
    renderSection([
      makeRow({
        link: 'https://www.instagram.com/p/Dcr9yaNoG6z/',
        climbUuid: 'climb-newest',
        climbName: 'Newest climb',
        layoutId: 1,
        angle: 40,
      }),
      makeRow({
        link: 'https://www.instagram.com/p/Dcr9yaNoG6z/',
        climbUuid: 'climb-older',
        climbName: 'Older climb',
        layoutId: 1,
        angle: 30,
        foreignUsername: 'filmer',
      }),
    ]);
    await screen.findByTestId('boardsesh-beta-list');
    const props = boardseshBetaListSpy.mock.lastCall?.[0] as {
      links: BetaLink[];
      getClimbName: (link: BetaLink) => string | null;
      getClimbHref: (link: BetaLink) => string | null;
    };
    const visibleLinks = dedupeBetaLinks(props.links);
    expect(visibleLinks).toHaveLength(1);
    expect(visibleLinks[0].foreign_username).toBe('filmer');
    expect(props.getClimbName(visibleLinks[0])).toBe('Newest climb');
    expect(props.getClimbHref(visibleLinks[0])).toContain('climb-newest');
  });

  it('keys the query by userId so different profiles do not share cache state', async () => {
    const rows = [makeRow({ link: 'https://instagram.com/p/aaa', climbName: 'A' })];
    const { unmount } = renderSection(rows, 'user-a');
    unmount();
    renderSection(rows, 'user-b');

    await waitFor(() => {
      expect(screen.getByTestId('boardsesh-beta-list')).toBeTruthy();
    });
    expect(mockRequest.mock.calls.map(([request]) => request.variables.userId)).toEqual(['user-a', 'user-b']);
  });
});
