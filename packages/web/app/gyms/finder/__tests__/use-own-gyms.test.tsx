import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GET_MY_GYMS } from '@boardsesh/graphql/operations/gyms';
import { useOwnGyms } from '../use-own-gyms';

const mocks = vi.hoisted(() => ({
  session: { status: 'unauthenticated', data: null } as { status: string; data: { user: { id: string } } | null },
  token: null as string | null,
  request: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock('@/app/components/providers/session-provider', () => ({ useBrowserSession: () => mocks.session }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: (enabled: boolean) => ({ token: enabled ? mocks.token : null, isLoading: false, error: null }),
}));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: (...args: unknown[]) => {
    mocks.createClient(...args);
    return { request: mocks.request };
  },
}));

function renderOwnGyms() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useOwnGyms(), { wrapper });
}

beforeEach(() => {
  mocks.session = { status: 'unauthenticated', data: null };
  mocks.token = null;
  mocks.request.mockReset();
  mocks.createClient.mockReset();
});

describe('useOwnGyms', () => {
  it('reads nothing for a signed-out visitor', () => {
    const { result } = renderOwnGyms();
    expect(result.current).toEqual([]);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('waits for the token before it reads', () => {
    mocks.session = { status: 'authenticated', data: { user: { id: 'user-1' } } };
    renderOwnGyms();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('reads your gyms with your token once you are signed in', async () => {
    mocks.session = { status: 'authenticated', data: { user: { id: 'user-1' } } };
    mocks.token = 'token-1';
    const gym = { slug: 'my-gym', name: 'My Gym', isPublic: true, boardTypes: ['kilter'] };
    mocks.request.mockResolvedValue({ myGyms: { gyms: [gym], totalCount: 1, hasMore: false } });

    const { result } = renderOwnGyms();

    await waitFor(() => expect(result.current).toEqual([gym]));
    expect(mocks.createClient).toHaveBeenCalledWith('token-1');
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({ document: GET_MY_GYMS, variables: { input: { limit: 50 } } }),
    );
  });
});
