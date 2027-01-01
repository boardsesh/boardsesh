// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GET_PROFILE_CHARTS, GET_USER_PROFILE_STATS, GET_USER_CLIMB_PERCENTILE } from '@boardsesh/graphql/operations';

// The You page's three reads refetch only when a tick changed AND the screen is
// on screen. These pin the two halves: an invalidation while disabled (off
// screen) sends nothing, and re-enabling (focus) fetches the stale data — so
// a tick logged elsewhere is on the You page when the climber opens it.

const requestMock = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ generation: 1, listeners: new Set<() => void>() }));
vi.mock('../../../auth-store', () => ({
  captureAuthCredentialGeneration: () => auth.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === auth.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    auth.listeners.add(listener);
    return () => auth.listeners.delete(listener);
  },
}));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

import { useProfileCharts, useUserProfileStats, useUserClimbPercentile } from '../use-you-data';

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
      { period: 'allTime', charts: { gradeFormat: 'v-grade', comparisonMode: 'trailing', timeframe: 'all' } },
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

beforeEach(() => {
  auth.generation = 1;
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
    act(() => {
      auth.generation += 1;
      auth.listeners.forEach((listener) => listener());
    });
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
