// @vitest-environment jsdom
// Opening the user drawer starts the standing read (#8409), so the "Your
// points" row is there with the drawer instead of arriving after it.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const request = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ isAuthenticated: true }));

vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => auth }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'user-1' : undefined, isLoading: false }),
}));

import { STORY_STANDING } from '../../../dev/fixtures/contributions';
import { contributionQueryKeys } from '../use-contribution-points';
import { usePointsPrefetch } from '../use-points-prefetch';

let queryClient: QueryClient;

function wrapper({ children }: { children?: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  request.mockResolvedValue({ myContributionStanding: STORY_STANDING });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  request.mockReset();
  auth.isAuthenticated = true;
});

describe('usePointsPrefetch', () => {
  it('reads the standing into the cache the drawer row reads from', async () => {
    const { result } = renderHook(() => usePointsPrefetch(), { wrapper });
    result.current();
    await waitFor(() =>
      expect(queryClient.getQueryData(contributionQueryKeys.standing('user-1'))).toEqual(STORY_STANDING),
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not read a standing that is under a minute old again', async () => {
    const { result } = renderHook(() => usePointsPrefetch(), { wrapper });
    result.current();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    result.current();
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reads nothing while signed out', () => {
    auth.isAuthenticated = false;
    const { result } = renderHook(() => usePointsPrefetch(), { wrapper });
    result.current();
    expect(request).not.toHaveBeenCalled();
  });
});
