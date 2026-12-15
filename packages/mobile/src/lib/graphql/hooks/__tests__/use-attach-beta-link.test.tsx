// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACH_BETA_LINK, type RecentBetaLinkGqlRow } from '@boardsesh/graphql/operations/beta-links';
import { invalidateBetaLinkQueries, useAttachBetaLink } from '../use-attach-beta-link';
import { useUserBetaLinks } from '../use-user-beta-links';

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'viewer-1', isLoading: false }),
}));

let queryClient: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function videoRow(shortcode: string, tickUuid: string): RecentBetaLinkGqlRow {
  return {
    climbName: 'Repeat project',
    boardType: 'kilter',
    layoutId: 1,
    betaLink: {
      climbUuid: 'climb-one',
      link: `https://www.instagram.com/reel/${shortcode}/`,
      foreignUsername: null,
      angle: 40,
      thumbnail: null,
      isListed: true,
      createdAt: '2026-12-15T00:00:00Z',
      tickUuid,
      boardId: null,
    },
  };
}

beforeEach(() => {
  requestMock.mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => queryClient.clear());

describe('beta attachment freshness', () => {
  it('invalidates the selected climb, picker availability, shelves and filtered lists', () => {
    const affected = [
      ['betaLinks', 'kilter', 'climb-one'],
      ['recentBetaLinks', 10, 'kilter', 1],
      ['userBetaLinks', 'viewer-1', 20, 'viewer-1'],
      ['userAscentsFeed', 'viewer-1', { statusMode: 'send' }],
      ['userGroupedAscentsFeed', 'viewer-1'],
      ['ascentCaptionMatches', 'viewer-1', 'caption'],
      ['sessionDetail', 'session-one'],
      ['searchClimbs', { boardName: 'kilter' }],
      ['infiniteSearchClimbs', { boardName: 'kilter' }],
      ['searchClimbsCount', { boardName: 'kilter' }],
      ['playlistClimbs', 'playlist-one'],
      ['smartPlaylist', 'LIKED_CLIMBS'],
      ['playlistSetters', 'playlist-one'],
    ];
    const unaffected = ['betaLinks', 'tension', 'climb-two'];
    for (const queryKey of [...affected, unaffected]) {
      queryClient.setQueryData(queryKey, { cached: true });
    }

    invalidateBetaLinkQueries(queryClient, 'kilter', 'climb-one');

    for (const queryKey of affected) {
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
    expect(queryClient.getQueryState(unaffected)?.isInvalidated).toBe(false);
  });

  it('refreshes an already-mounted shelf and retains both videos for the same climb', async () => {
    const previous = videoRow('PreviousBeta', 'tick-one');
    const next = videoRow('ImprovedBeta', 'tick-two');
    let saved = false;
    requestMock.mockImplementation((request: unknown) => {
      if (request === ATTACH_BETA_LINK) {
        saved = true;
        return Promise.resolve({ attachBetaLink: true });
      }
      return Promise.resolve({ userBetaLinks: saved ? [next, previous] : [previous] });
    });
    const { result } = renderHook(() => ({ shelf: useUserBetaLinks('viewer-1'), attach: useAttachBetaLink() }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.shelf.videos).toHaveLength(1));

    await act(async () => {
      await result.current.attach.mutateAsync({
        boardType: 'kilter',
        climbUuid: 'climb-one',
        link: next.betaLink.link,
        tickUuid: 'tick-two',
        angle: 40,
      });
    });

    await waitFor(() => expect(result.current.shelf.videos).toHaveLength(2));
    expect(result.current.shelf.videos.map((video) => video.betaLink.tick_uuid)).toEqual(['tick-two', 'tick-one']);
  });
});
