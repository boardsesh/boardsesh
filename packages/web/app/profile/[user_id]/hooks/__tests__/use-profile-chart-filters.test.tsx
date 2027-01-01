// @vitest-environment jsdom

import { useMemo, type ReactNode } from 'react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { useProfileData } from '../use-profile-data';

const mocks = vi.hoisted(() => ({ login: 'first', tokenState: 'ready', request: vi.fn() }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useBrowserSession: () =>
    mocks.login
      ? { data: { user: { id: 'viewer' }, authSessionId: mocks.login }, status: 'authenticated' }
      : { data: null, status: 'unauthenticated' },
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({
    token: mocks.tokenState === 'ready' ? mocks.login || null : null,
    isLoading: mocks.tokenState === 'loading',
  }),
}));
vi.mock('@/app/hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage: vi.fn() }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request: mocks.request }) }));

function setup(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })) {
  return renderHook(
    (userId: string) =>
      useProfileData(
        userId,
        useMemo(
          () => ({
            initialProfile: {
              id: userId,
              email: undefined,
              name: 'Climber',
              image: null,
              profile: null,
              credentials: [],
              followerCount: 0,
              followingCount: 0,
              isFollowedByMe: false,
            },
            initialProfileStats: { totalDistinctClimbs: 0, layoutStats: [] },
            initialPercentile: null,
          }),
          [userId],
        ),
      ),
    {
      initialProps: 'climber',
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    },
  );
}

beforeEach(() => {
  mocks.login = 'first';
  mocks.tokenState = 'ready';
  mocks.request
    .mockReset()
    .mockResolvedValueOnce({ profileSummary: { charts: { layoutNames: [], activityCount: 8 } } });
  mocks.request.mockImplementation(() => new Promise(() => {}));
});

it.each(['climber', 'login'])('retains charts while filtering and clears them on a different %s', async (change) => {
  const { result, rerender } = setup();
  await waitFor(() => expect(result.current.activityCount).toBe(8));
  act(() => result.current.setSelectedBoard('moonboard'));
  expect(result.current.activityCount).toBe(8);
  expect(result.current.loadingAggregated).toBe(false);
  expect(result.current.refreshingCharts).toBe(true);
  if (change === 'login') {
    mocks.login = 'second';
  }
  rerender(change === 'login' ? 'climber' : 'another');
  expect(result.current.activityCount).toBeNull();
});

it('resets custom dates to a preset when the viewer leaves', async () => {
  const { result, rerender } = setup();
  await waitFor(() => expect(result.current.activityCount).toBe(8));
  act(() => {
    result.current.setFromDate('2026-10-22');
    result.current.setToDate('2026-10-23');
    result.current.setUnifiedTimeframe('custom');
  });
  mocks.login = '';
  rerender('climber');
  expect(result.current.allowCustomDates).toBe(false);
  expect(result.current.unifiedTimeframe).toBe('all');
  expect(mocks.request.mock.lastCall?.[0].variables.input.charts).toMatchObject({
    timeframe: 'all',
    fromDate: null,
    toDate: null,
  });
});

it('hides a placeholder for a different filter when offline and resumes with the requested scope', async () => {
  const { result } = setup();
  await waitFor(() => expect(result.current.activityCount).toBe(8));
  mocks.request.mockResolvedValueOnce({ profileSummary: { charts: { layoutNames: [], activityCount: 2 } } });
  try {
    act(() => {
      onlineManager.setOnline(false);
      result.current.setSelectedBoard('moonboard');
    });
    await waitFor(() => expect(result.current.chartFailure?.offline).toBe(true));
    expect(result.current.refreshingCharts).toBe(false);
    expect(result.current.activityCount).toBeNull();
    expect(result.current.loadingAggregated).toBe(false);
  } finally {
    act(() => onlineManager.setOnline(true));
  }
  await waitFor(() => expect(result.current.activityCount).toBe(2));
  expect(result.current.chartFailure).toBeNull();
});

it('retries a failed token request before fetching signed-in charts', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  mocks.tokenState = 'loading';
  const { result, rerender } = setup(client);
  expect(result.current.loadingAggregated).toBe(true);
  expect(result.current.chartFailure).toBeNull();
  mocks.tokenState = 'failed';
  rerender('climber');
  expect(result.current.loadingAggregated).toBe(false);
  act(() => result.current.chartFailure?.retry());
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['wsAuthToken'] });
  expect(mocks.request).not.toHaveBeenCalled();
  mocks.tokenState = 'ready';
  rerender('climber');
  await waitFor(() => expect(result.current.activityCount).toBe(8));
  expect(result.current.chartFailure).toBeNull();
});
