// @vitest-environment node

import React from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vite-plus/test';
import { useProfileData } from '../use-profile-data';

vi.mock('@/app/components/providers/session-provider', () => ({ useBrowserSession: () => ({ data: null }) }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: undefined }) }));
vi.mock('@/app/hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage: vi.fn() }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: vi.fn() }));

function ProfileProbe() {
  useProfileData('climber', {
    initialProfileStats: { totalDistinctClimbs: 0, layoutStats: [] },
    initialAllBoardsTicks: { kilter: [] },
    initialPercentile: null,
  });
  return null;
}

it('releases profile queries with the server render without scheduling GC timers', () => {
  vi.useFakeTimers();
  const client = new QueryClient();
  try {
    renderToString(
      <QueryClientProvider client={client}>
        <ProfileProbe />
      </QueryClientProvider>,
    );

    // SSR never subscribes, so a finite gcTime would leave each timer holding
    // the query, its client and the request context after the response.
    expect(client.getQueryCache().getAll()).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    client.clear();
    vi.useRealTimers();
  }
});
