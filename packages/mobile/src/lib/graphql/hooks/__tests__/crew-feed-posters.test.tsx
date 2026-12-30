// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
import { renewBrokenPosters } from '../../../climb-videos/crew-posters';
import { refreshHostedLists } from '../../../climb-videos/video-lists';
import { useCrewFeed } from '../use-crew-feed';

const MINUTE = 60_000;
const page = (videos: unknown[]) => ({
  crewFeed: {
    items: [{ __typename: 'CrewSessionItem', id: 'session:1', session: { sessionId: '1', videos } }],
    cursor: null,
    hasMore: false,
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
  act(() => renewBrokenPosters(client));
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
    await later(MINUTE);
    act(() => {
      renewBrokenPosters(client);
      renewBrokenPosters(client);
    });
    await later(0);
    expect(app.request).toHaveBeenCalledTimes(2);
    // The new ones don't load either.
    await later(MINUTE);
    await breakOne();
    await later(30 * MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(2);
    // By now those can have run out too.
    await later(30 * MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(3);
  });

  it('do not ask again when the request for new links fails', async () => {
    await open();
    app.request.mockRejectedValue(new Error('no signal'));
    await later(MINUTE);
    await breakOne();
    await later(MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('are not to blame on links that just came', async () => {
    await open();
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(1);
    // That did not use up the one time.
    await later(MINUTE);
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('get new links as they come back to a feed older than those last', async () => {
    await open();
    await later(54 * MINUTE);
    await comeBack();
    expect(app.request).toHaveBeenCalledTimes(1);
    await later(2 * MINUTE);
    await comeBack();
    await comeBack();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('are no reason to ask for a feed without videos', async () => {
    await open([]);
    await later(120 * MINUTE);
    await comeBack();
    await breakOne();
    expect(app.request).toHaveBeenCalledTimes(1);
  });

  it('go with a video that was deleted or reported: the lists refresh the feed', async () => {
    await open();
    act(() => refreshHostedLists(client));
    await later(0);
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('come with what the feed says about likes, comments and logs', async () => {
    const video = row();
    await open([video]);
    expect(app.heard).toEqual([[video]]);
  });
});
