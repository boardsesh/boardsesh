// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: { canWatch: true, asked: 0, lists: 0, list: async (): Promise<unknown[]> => [] },
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'me' : undefined }),
}));
vi.mock('../../../lib/climb-videos/videos-on-logs', () => ({
  videosOnLogs: async () => {
    phone.asked += 1;
    return new Map([['log-1', 2]]);
  },
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  userVideos: () => {
    phone.lists += 1;
    return phone.list();
  },
}));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch }),
}));

import { refreshVideoLists } from '../../../lib/climb-videos/video-lists';
import { useVideosOnLogs } from '../use-videos-on-logs';

let client: QueryClient;
const settled = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 10)));
async function open(isOwner?: boolean) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useVideosOnLogs(isOwner), { wrapper });
  await settled();
  return async () => [...(await result.current(['log-1'])).entries()];
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(phone, { canWatch: true, asked: 0, lists: 0, list: async () => [] });
});

it('asks nothing for a climber who can not watch videos', async () => {
  phone.canWatch = false;
  const count = await open();
  expect(await count()).toEqual([]);
  expect([phone.asked, phone.lists]).toEqual([0, 0]);
});

it('knows before they delete that they have no video at all', async () => {
  const count = await open();
  expect(await count()).toEqual([]);
  expect([phone.asked, phone.lists]).toEqual([0, 1]);
});

it('asks which logs have one for a climber with videos', async () => {
  phone.list = async () => ['a video'];
  const count = await open();
  expect(await count()).toEqual([['log-1', 2]]);
});

it('asks too while it does not know whether they have any', async () => {
  phone.list = () => new Promise(() => {});
  const count = await open();
  expect(await count()).toEqual([['log-1', 2]]);
});

it('hears about their first video when that is posted', async () => {
  const count = await open();
  phone.list = async () => ['a video'];
  refreshVideoLists(client);
  await settled();
  expect(await count()).toEqual([['log-1', 2]]);
});

it('looks for nothing in the logbook of another climber', async () => {
  await open(false);
  expect(phone.lists).toBe(0);
});
