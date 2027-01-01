// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GET_USER_PROFILE_STATS, GET_USER_CLIMB_PERCENTILE } from '@boardsesh/graphql/operations';
import { GET_PROFILE_CHARTS } from '../../profile-activity-operations';
import { invalidateCredentialSnapshots } from '../../../privacy/privacy-cache';

// The You page's three reads refetch only when a tick changed AND the screen is
// on screen. These pin the two halves: an invalidation while disabled (off
// screen) sends nothing, and re-enabling (focus) fetches the stale data — so
// a tick logged elsewhere is on the You page when the climber opens it.

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../use-session-artwork-request', () => ({ useSessionArtworkRequest: () => requestMock }));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

import {
  useProfileCharts,
  useUserProfileStats,
  useUserClimbPercentile,
  useUserAscentsFeed,
  useUserGroupedAscentsFeed,
} from '../use-you-data';

function makeWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

function useYouPageReads(onScreen: boolean) {
  return {
    ticks: useProfileCharts(
      'user-1',
      {
        period: 'allTime',
        charts: { gradeFormat: 'v-grade', comparisonMode: 'trailing', timeframe: 'all' },
      },
      { onScreen },
    ),
    stats: useUserProfileStats('user-1', { onScreen }),
    percentile: useUserClimbPercentile('user-1', { onScreen }),
  };
}

function callsFor(document: string) {
  return requestMock.mock.calls.filter(([calledDocument]) => (calledDocument?.document ?? calledDocument) === document)
    .length;
}

afterEach(cleanup);

beforeEach(() => {
  requestMock.mockReset();
  requestMock.mockImplementation((document: string) => {
    if (typeof document === 'object') {
      return Promise.resolve({ profileSummary: { charts: { activityCount: 0 } } });
    }
    if (document === GET_USER_PROFILE_STATS) {
      return Promise.resolve({ userProfileStats: null });
    }
    return Promise.resolve({ userClimbPercentile: null });
  });
});

describe('You page read freshness', () => {
  it('keeps Progress mounted for a filter change and clears it for another profile', async () => {
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(
      ({ userId, boardType }) =>
        useProfileCharts(userId, {
          period: 'allTime',
          boardType,
          charts: { gradeFormat: 'v-grade', comparisonMode: 'trailing', timeframe: 'all' },
        }),
      { wrapper, initialProps: { userId: 'user-1', boardType: 'kilter' } },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    requestMock.mockImplementation(() => new Promise(() => {}));
    rerender({ userId: 'user-1', boardType: 'tension' });
    expect(result.current.isPending).toBe(false);
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.activityCount).toBe(0);
    rerender({ userId: 'user-2', boardType: 'tension' });
    expect(result.current.data).toBeUndefined();
  });

  it('retires a mounted chart immediately when a different viewer signs in', async () => {
    const { wrapper } = makeWrapper();
    requestMock.mockResolvedValueOnce({ profileSummary: { charts: { activityCount: 42 } } });
    const { result } = renderHook(() => useYouPageReads(true), { wrapper });
    await waitFor(() => expect(result.current.ticks.data?.activityCount).toBe(42));
    let finish!: (data: unknown) => void;
    requestMock.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    act(() => invalidateCredentialSnapshots());
    expect(result.current.ticks.data).toBeUndefined();
    expect(callsFor(GET_PROFILE_CHARTS)).toBe(2);
    finish({ profileSummary: { charts: { activityCount: 0 } } });
    await waitFor(() => expect(result.current.ticks.data?.activityCount).toBe(0));
  });

  it('marks the reads stale off screen and refetches them once the screen is back', async () => {
    const { queryClient, wrapper } = makeWrapper();
    const { result, rerender } = renderHook(({ onScreen }) => useYouPageReads(onScreen), {
      wrapper,
      initialProps: { onScreen: true },
    });
    await waitFor(() => expect(result.current.percentile.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.ticks.isSuccess).toBe(true));
    expect(callsFor(GET_PROFILE_CHARTS)).toBe(1);
    expect(callsFor(GET_USER_PROFILE_STATS)).toBe(1);

    // The climber leaves for a climb and logs a tick there.
    rerender({ onScreen: false });
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['userTicks'] });
      await queryClient.invalidateQueries({ queryKey: ['userProfileStats'] });
      await queryClient.invalidateQueries({ queryKey: ['userClimbPercentile'] });
    });
    expect(callsFor(GET_PROFILE_CHARTS)).toBe(1);
    expect(callsFor(GET_USER_PROFILE_STATS)).toBe(1);

    // Back on the You page: the stale reads refetch, once.
    rerender({ onScreen: true });
    await waitFor(() => expect(callsFor(GET_PROFILE_CHARTS)).toBe(2));
    await waitFor(() => expect(callsFor(GET_USER_PROFILE_STATS)).toBe(2));
    await waitFor(() => expect(callsFor(GET_USER_CLIMB_PERCENTILE)).toBe(2));
  });

  it('does not refetch fresh data on refocus', async () => {
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(({ onScreen }) => useYouPageReads(onScreen), {
      wrapper,
      initialProps: { onScreen: true },
    });
    await waitFor(() => expect(result.current.ticks.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.stats.isSuccess).toBe(true));

    rerender({ onScreen: false });
    rerender({ onScreen: true });
    // Nothing invalidated and well inside the 30-minute staleTime.
    await act(async () => {
      await Promise.resolve();
    });
    expect(callsFor(GET_PROFILE_CHARTS)).toBe(1);
    expect(callsFor(GET_USER_PROFILE_STATS)).toBe(1);
  });

  it('keeps the last numbers through an off-screen gap longer than gcTime', async () => {
    // An unsubscribed query would be garbage-collected here and come back as a
    // skeleton; a disabled one keeps its observer, so the entry stays.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 20 } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result, rerender } = renderHook(({ onScreen }) => useYouPageReads(onScreen), {
      wrapper,
      initialProps: { onScreen: true },
    });
    await waitFor(() => expect(result.current.stats.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.ticks.isSuccess).toBe(true));

    rerender({ onScreen: false });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    rerender({ onScreen: true });

    expect(result.current.ticks.isSuccess).toBe(true);
    expect(result.current.stats.isSuccess).toBe(true);
    expect(callsFor(GET_PROFILE_CHARTS)).toBe(1);
  });

  it('refetches straight away when the invalidation lands while the screen is up', async () => {
    const { queryClient, wrapper } = makeWrapper();
    const { result } = renderHook(() => useYouPageReads(true), { wrapper });
    await waitFor(() => expect(result.current.stats.isSuccess).toBe(true));

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['userProfileStats'] });
    });
    expect(callsFor(GET_USER_PROFILE_STATS)).toBe(2);
  });
});

describe('Logbook paging', () => {
  it.each([false, true])('continues a split group with both offsets (sessions=%s)', async (withSessions) => {
    const { wrapper } = makeWrapper();
    const nextGroupPage = { offset: 3, groupItemOffset: 17 };
    requestMock
      .mockResolvedValueOnce({
        userGroupedAscentsFeed: { groups: [], hasMore: true, nextGroupPage },
      })
      .mockResolvedValueOnce({ userGroupedAscentsFeed: { groups: [], hasMore: false } });
    const { result } = renderHook(
      () => useUserGroupedAscentsFeed('climber', { boardType: 'kilter' }, { withSessions }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    const [document, variables] = requestMock.mock.calls[1];
    expect(document).toContain('nextGroupPage { offset groupItemOffset }');
    expect(document).not.toContain('requiresSignIn');
    expect(document.includes('viewerCanShareArtwork')).toBe(withSessions);
    expect(variables.input).toEqual({ boardType: 'kilter', limit: 20, ...nextGroupPage });
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it.each([false, true])(
    'keeps flat page offsets and clears previous viewer data (sessions=%s)',
    async (withSessions) => {
      const { wrapper } = makeWrapper();
      requestMock
        .mockResolvedValueOnce({ userAscentsFeed: { items: [], hasMore: true } })
        .mockResolvedValueOnce({ userAscentsFeed: { items: [], hasMore: false } })
        .mockReturnValueOnce(new Promise(() => {}));
      const { result } = renderHook(() => useUserAscentsFeed('climber', {}, { withSessions }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.hasNextPage).toBe(true));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      const [document, variables] = requestMock.mock.calls[1];
      expect(document).not.toContain('requiresSignIn');
      expect(document).not.toContain('nextGroupPage');
      expect(document.includes('viewerCanShareArtwork')).toBe(withSessions);
      expect(variables.input).toEqual({ limit: 20, offset: 20 });
      act(() => invalidateCredentialSnapshots());
      expect(result.current.data).toBeUndefined();
    },
  );
});
