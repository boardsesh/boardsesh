// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../../client', () => ({ getHttpClient: () => ({ request: async () => ({ attachBetaLink: true }) }) }));

import { climbVideosKey } from '../../../climb-videos/video-lists';
import { useAttachBetaLink } from '../use-beta-links';

afterEach(cleanup);

it('asks for the videos of the climb again too, because one of them may stand in for the new link', async () => {
  const client = new QueryClient();
  const links = ['betaLinks', 'kilter', 'climb-1'];
  const videos = climbVideosKey(1, 'kilter', 'climb-1');
  client.setQueryData(links, { betaLinks: [] });
  client.setQueryData(videos, []);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useAttachBetaLink(), { wrapper });
  const link = 'https://www.instagram.com/reel/Mine/';
  await act(() => result.current.mutateAsync({ boardType: 'kilter', climbUuid: 'climb-1', link }));
  expect([links, videos].map((queryKey) => client.getQueryState(queryKey)?.isInvalidated)).toEqual([true, true]);
  client.clear();
});
