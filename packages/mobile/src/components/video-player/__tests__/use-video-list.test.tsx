// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ climbVideos: vi.fn(), userVideos: vi.fn() }));
vi.mock('../../../lib/video-post/climb-video-requests', () => server);
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: true, canWatch: true, isAsking: false }),
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'alex' }) }));
vi.mock('../../../lib/video-post/use-video-posts', () => {
  const none: never[] = [];
  return { useVideoPosts: () => none, useAllVideoPosts: () => none };
});
vi.mock('../../../lib/graphql/hooks/use-session-page', () => ({ useSessionPage: () => ({}) }));
vi.mock('../../climb-videos/use-beta-videos', () => ({ useBetaVideos: () => ({}) }));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { refreshVideoLists, userVideosKey } from '../../../lib/climb-videos/video-lists';
import { useClimberVideoList, useMoreInTime } from '../use-video-list';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rows = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => row({ id: `video-${from + index}` }));
const from = { kind: 'climber', userId: 'kim', pageSize: 5 } as const;

/** Five of Kim's seven videos are here, and every answer takes a moment. */
function swipes() {
  vi.useFakeTimers();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server.userVideos.mockReset().mockImplementation(async (_user: string, _limit: number, offset: number) => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return offset === 0 ? rows(0, 5) : rows(5, 2);
  });
  client.setQueryData(userVideosKey(1, 'kim', 5), { pages: [rows(0, 5)], pageParams: [0] });
  const handed = rows(0, 5).map(shownRow);
  const { result, rerender } = renderHook(
    ({ active }) => {
      const list = useClimberVideoList(handed[0], { videos: handed, from }, from);
      useMoreInTime(list.videos.length, list.loadMore, active);
      return list;
    },
    {
      initialProps: { active: 0 },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  return {
    client,
    waits: (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      }),
    goesTo: (active: number) => rerender({ active }),
    has: () => [result.current.videos.length, result.current.rest],
    asked: () => server.userVideos.mock.calls.map(([, , offset]) => offset),
  };
}

describe('the videos of a climber, near the end of the page they came with', () => {
  it('keeps cached follower rows out of the player opened from a restricted shelf', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = userVideosKey(1, 'kim', 5);
    for (const cachedKey of [key, [...key, 'restricted']]) {
      client.setQueryData(cachedKey, { pages: [rows(5, 1)], pageParams: [0] });
    }
    server.userVideos.mockReset().mockResolvedValue(rows(0, 2));
    const opened = shownRow(rows(0, 1)[0]);
    const restricted = { ...from, restrictedProfile: true };
    const { result } = renderHook(
      () => useClimberVideoList(opened, { videos: [opened], from: restricted }, restricted),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    expect(result.current.videos.map(({ id }) => id)).toEqual(['video-0']);
    await waitFor(() => expect(result.current.rest).toBe('all'));
    expect(result.current.videos.map(({ id }) => id)).toEqual(['video-0', 'video-1']);
    client.clear();
  });

  it('go on with the next page, asked for once', async () => {
    const { waits, goesTo, has, asked } = swipes();
    await waits(5);
    expect([has(), asked()]).toEqual([[5, 'coming'], []]);
    goesTo(3);
    goesTo(4);
    await waits(100);
    expect([has(), asked()]).toEqual([[7, 'all'], [5]]);
  });

  it('go on as well when the list was being asked for again, as for a video that is gone', async () => {
    const { client, waits, goesTo, has, asked } = swipes();
    await waits(5);
    act(() => refreshVideoLists(client));
    await waits(5);
    goesTo(3);
    await waits(200);
    expect([has(), asked()]).toEqual([
      [7, 'all'],
      [0, 5],
    ]);
  });
});
