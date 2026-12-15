// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useAttachBetaLink } from '../use-attach-beta-link';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));

describe('attaching beta', () => {
  it('refreshes missing-beta results, count and playlists after the save succeeds', async () => {
    const queryClient = new QueryClient();
    const affected = [
      ['infiniteSearchClimbs', { betaVideoFilter: 'without_beta' }],
      ['searchClimbsCount', { betaVideoFilter: 'without_beta' }],
      ['playlistClimbs', 'playlist-one', { betaVideoFilter: 'without_my_beta' }],
    ];
    for (const queryKey of affected) {
      queryClient.setQueryData(queryKey, { cached: true });
    }
    request.mockResolvedValueOnce({ attachBetaLink: true });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useAttachBetaLink(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        boardType: 'kilter',
        climbUuid: 'climb-one',
        link: 'https://instagram.com/reel/abc/',
      });
    });
    for (const queryKey of affected) {
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
    unmount();
    queryClient.clear();
  });
});
