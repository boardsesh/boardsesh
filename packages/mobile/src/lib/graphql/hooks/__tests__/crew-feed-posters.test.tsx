// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { app } = vi.hoisted(() => ({
  app: { request: vi.fn(), focus: undefined as (() => void) | undefined, heard: [] as unknown[] },
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) =>
    useEffect(() => {
      app.focus = effect;
      effect();
    }, [effect]),
}));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: app.request }) }));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'viewer' }) }));
vi.mock('../../../video-post/climb-video-requests', () => ({
  listening: () => (rows: unknown) => app.heard.push(rows),
}));

import { row } from '../../../climb-videos/__tests__/fixture';
import { onPosterRetry, renewOldPosters } from '../../../climb-videos/crew-posters';
import { refreshHostedLists, refreshVideoLists } from '../../../climb-videos/video-lists';
import { useCrewFeed } from '../use-crew-feed';

const MINUTE = 60_000;
const page = (videos: unknown[], cursor: string | null = null) => ({
  crewFeed: {
    items: [{ __typename: 'CrewSessionItem', id: 'session:1', session: { sessionId: '1', videos } }],
    cursor,
    hasMore: cursor !== null,
  },
});
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const comeBack = async () => {
  act(() => app.focus?.());
  await later(0);
};
const breakOne = async () => {
  act(() => renewOldPosters(client));
  await later(0);
};
const open = async (videos: unknown[] = [row()]) => {
  app.request.mockImplementation(async () => page(videos));
  const hook = renderHook(() => useCrewFeed(true), { wrapper });
  await later(0);
  expect(app.request).toHaveBeenCalledTimes(1);
  return hook;
};

beforeEach(() => {
  vi.useFakeTimers();
  app.request.mockReset();
  app.heard = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * MINUTE } } });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe('the stills on the crew feed', () => {
  it('get new links once when some did not load, however many they are and however often', async () => {
    await open();
    await later(60 * MINUTE);
    act(() => {
      renewOldPosters(client);
      renewOldPosters(client);
    });
    await later(0);
    expect(app.request).toHaveBeenCalledTimes(2);
    // The new ones don't load either.
    await breakOne();
    await later(59 * MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(2);
    // By now those can have run out too.
    await later(MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(3);
  });

  it('leave the feed alone on links that still work: the server would give the same ones', async () => {
    await open();
    await later(59 * MINUTE);
    await breakOne();
    await comeBack();
    expect(app.request).toHaveBeenCalledTimes(1);
    await later(MINUTE);
    await comeBack();
    await comeBack();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('wait a minute after a request for new links that failed', async () => {
    await open();
    app.request.mockRejectedValue(new Error('no signal'));
    await later(60 * MINUTE);
    await breakOne();
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(2);
    await later(MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(3);
  });

  it('are as old as the first page, also after a page that came later', async () => {
    app.request.mockImplementation(async (_query, { input }: { input: { cursor: string | null } }) =>
      page([row()], input.cursor === null ? 'next' : null),
    );
    const { result } = renderHook(() => useCrewFeed(true), { wrapper });
    await later(0);
    await later(50 * MINUTE);
    act(() => void result.current.fetchNextPage());
    await later(10 * MINUTE);
    expect(app.request).toHaveBeenCalledTimes(2);
    await comeBack();
    // Both pages.
    expect(app.request).toHaveBeenCalledTimes(4);
    await later(59 * MINUTE);
    await comeBack();
    expect(app.request).toHaveBeenCalledTimes(4);
  });

  it('that did not load try again as they come back to Home, and with the connection', async () => {
    await open();
    const tryAgain = vi.fn();
    const stop = onPosterRetry(tryAgain);
    await comeBack();
    expect(tryAgain).toHaveBeenCalledTimes(1);
    act(() => onlineManager.setOnline(false));
    expect(tryAgain).toHaveBeenCalledTimes(1);
    act(() => onlineManager.setOnline(true));
    expect(tryAgain).toHaveBeenCalledTimes(2);
    stop();
    await comeBack();
    expect(tryAgain).toHaveBeenCalledTimes(2);
  });

  it('are no reason to ask for a feed without videos', async () => {
    await open([]);
    await later(120 * MINUTE);
    await comeBack();
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(1);
  });

  it('go with a video that was deleted or reported, and stay for a like that failed or a link', async () => {
    await open();
    act(() => refreshHostedLists(client));
    await later(0);
    expect(app.request).toHaveBeenCalledTimes(1);
    act(() => refreshVideoLists(client));
    await later(0);
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('come with what the feed says about likes, comments and logs', async () => {
    const video = row();
    await open([video]);
    expect(app.heard).toEqual([[video]]);
  });
});
