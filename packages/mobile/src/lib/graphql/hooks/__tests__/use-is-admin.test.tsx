// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../operations', () => ({ GET_PROFILE_ADMIN_FLAG: 'query' }));

import { useIsAdmin } from '../use-is-admin';

describe('useIsAdmin', () => {
  it('stays answered when a later refetch fails', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    request.mockResolvedValueOnce({ profile: { isAdmin: false } });
    const { result } = renderHook(() => useIsAdmin(), { wrapper });
    expect(result.current.isAnswered).toBe(false);
    await waitFor(() => expect(result.current.isAnswered).toBe(true));

    request.mockRejectedValue(new Error('offline'));
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ['profileAdminFlag'] });
    });
    expect(queryClient.getQueryState(['profileAdminFlag'])?.status).toBe('error');
    expect(result.current).toMatchObject({ isAdmin: false, isAnswered: true });
  });
});
