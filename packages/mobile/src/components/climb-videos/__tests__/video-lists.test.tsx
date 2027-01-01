// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { phone } = vi.hoisted(() => ({
  phone: {
    access: { canPost: true, canWatch: true, isAsking: false },
    generation: 1,
    viewer: 'alex',
    posts: [] as unknown[],
    links: { data: [] as { climb_uuid: string; link: string }[] | undefined, isLoading: false, isError: false },
    loadedLinks: 0,
    isLoadingMore: false,
    refetchedLinks: 0,
  },
}));
const server = vi.hoisted(() => ({ climbVideos: vi.fn(), userVideos: vi.fn() }));
vi.mock('../../../lib/video-post/climb-video-requests', () => server);
vi.mock('../../video-post/use-climb-video-access', () => ({ useClimbVideoAccess: () => phone.access }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: phone.viewer }) }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  useVideoPosts: () => phone.posts,
  useAllVideoPosts: (enabled: boolean) => (enabled ? phone.posts : NO_POSTS),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBetaLinks: () => ({ ...phone.links, isRefetching: false, refetch: () => void (phone.refetchedLinks += 1) }),
  useUserBetaLinks: () => ({
    videos: phone.links.data ?? [],
    isLoading: phone.links.isLoading,
    isLoadingMore: phone.isLoadingMore,
    hasError: phone.links.isError,
    loadMore,
    refetch: refetchLinks,
  }),
}));

import { myRow, post, row, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos, linkId, linkVideoId } from '../../../lib/climb-videos/gone-videos';
import { userVideosKey } from '../../../lib/climb-videos/video-lists';
import { useBetaVideos } from '../use-beta-videos';
import { useUserVideos } from '../use-user-videos';

const NO_POSTS: readonly never[] = [];
const loadMore = () => void (phone.loadedLinks += 1);
const refetchLinks = () => void (phone.refetchedLinks += 1);
const reel = (name: string, climb = 'climb-1') => ({
  climb_uuid: climb,
  link: `https://www.instagram.com/reel/${name}/`,
});
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
/** Until nothing is asked for any more, and what came in has been told: the client does that on a timer of its own. */
const settled = () =>
  act(async () => {
    await vi.waitFor(() => expect(client.isFetching()).toBe(0), { interval: 1 });
    await new Promise((resolve) => setTimeout(resolve));
  });
const onClimb = (enabled?: boolean) =>
  renderHook(() => useBetaVideos('kilter', 'climb-1', enabled), { wrapper }).result;
const keys = (items: readonly { key: string }[]) => items.map(({ key }) => key);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server.climbVideos.mockReset().mockResolvedValue([row({ id: 'kims' })]);
  server.userVideos.mockReset().mockResolvedValue([]);
  Object.assign(phone, {
    access: { canPost: true, canWatch: true, isAsking: false },
    generation: 1,
    viewer: 'alex',
    posts: [],
    links: { data: [reel('aaa')], isLoading: false, isError: false },
    loadedLinks: 0,
    isLoadingMore: false,
    refetchedLinks: 0,
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  goneVideos.clear();
});

describe('the videos of a climb', () => {
  it('are both kinds, once both are in', async () => {
    const result = onClimb();
    expect([keys(result.current.items), result.current.isLoading, result.current.isKnown]).toEqual([[], true, false]);
    await settled();
    expect(keys(result.current.items)).toEqual(['kims', expect.stringContaining('aaa')]);
    expect([result.current.isLoading, result.current.isKnown]).toEqual([false, true]);
  });

  it('are one card and count as one when a send is also a reel, until the video goes', async () => {
    phone.links.data = [reel('kims'), reel('aaa')];
    server.climbVideos.mockResolvedValue([row({ id: 'kims', linksElsewhere: [reel('kims').link] })]);
    const result = onClimb();
    await settled();
    expect(keys(result.current.items)).toEqual(['kims', expect.stringContaining('aaa')]);
    act(() => goneVideos.hide(['kims']));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('kims'), expect.stringContaining('aaa')]);
  });

  it('are only links, without a request, for whoever can not watch the rest', async () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    const result = onClimb();
    expect([result.current.items.length, result.current.isLoading, result.current.isKnown]).toEqual([1, false, true]);
    await settled();
    act(() => result.current.refetch());
    expect([server.climbVideos.mock.calls.length, phone.refetchedLinks]).toEqual([0, 1]);
  });

  it('are not asked for by a line that may only say what is known', async () => {
    const result = onClimb(false);
    await settled();
    expect(server.climbVideos).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });

  it('are the links when the others do not come, and say so', async () => {
    server.climbVideos.mockRejectedValue(new Error('offline'));
    const result = onClimb();
    await settled();
    expect(keys(result.current.items)).toEqual([expect.stringContaining('aaa')]);
    expect([result.current.isError, result.current.isLoading]).toEqual([true, false]);
  });

  it('are not counted before the links are in, whichever comes first', async () => {
    phone.links = { data: undefined, isLoading: true, isError: false };
    const { result, rerender } = renderHook(() => useBetaVideos('kilter', 'climb-1'), { wrapper });
    await settled();
    expect([result.current.items.length, result.current.isKnown]).toEqual([1, false]);
    phone.links = { data: [reel('aaa'), reel('bbb'), reel('ccc')], isLoading: false, isError: false };
    rerender();
    expect([result.current.items.length, result.current.isKnown]).toEqual([4, true]);
    // The links that did not load again are not on the climb either.
    phone.links = { ...phone.links, isError: true };
    rerender();
    expect([result.current.items.length, result.current.isKnown]).toEqual([1, false]);
  });

  it('are not counted while the ones posted here are asked for again, or were never asked for', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 50 } } });
    server.climbVideos.mockRejectedValueOnce(new Error('offline'));
    const result = onClimb();
    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.fetchFailureCount).toBe(1));
    expect([result.current.items.length, result.current.isKnown]).toEqual([1, false]);
    await settled();
    expect([result.current.items.length, result.current.isKnown]).toEqual([2, true]);
    client.clear();
    expect(onClimb(false).current.isKnown).toBe(false);
  });

  it('start with their own from this phone, also without a signal', () => {
    phone.posts = [post({ status: UPLOADING })];
    phone.links = { data: undefined, isLoading: true, isError: false };
    server.climbVideos.mockReturnValue(new Promise(() => {}));
    const result = onClimb();
    expect(keys(result.current.items)).toEqual(['video-1']);
    expect(result.current.inTheLine?.id).toBe('video-1');
  });

  it('lose a deleted one at once', async () => {
    const result = onClimb();
    await settled();
    act(() => goneVideos.hide(['kims']));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('aaa')]);
  });

  it('lose a reported link at once, however its address is written, and have it back when the report failed', () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    phone.links.data = [reel('aaa'), reel('bbb')];
    const result = onClimb();
    const reported = { climb_uuid: 'climb-1', link: 'https://instagram.com/p/aaa/?igsh=tracking' };
    act(() => goneVideos.hide([linkId(reported)]));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('bbb')]);
    act(() => goneVideos.show(linkId(reported)));
    expect(result.current.items).toHaveLength(2);
  });

  it('keep a link that was reported on another climb', () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    const result = onClimb();
    act(() => goneVideos.hide([linkId(reel('aaa', 'climb-2'))]));
    expect(result.current.items).toHaveLength(1);
  });

  it('are asked for again by the next account, which may not see the same ones', async () => {
    const { result, rerender } = renderHook(() => useBetaVideos('kilter', 'climb-1'), { wrapper });
    await settled();
    phone.generation = 2;
    server.climbVideos.mockReturnValue(new Promise(() => {}));
    rerender();
    expect(server.climbVideos).toHaveBeenCalledTimes(2);
    expect(keys(result.current.items)).toEqual([]);
  });

  it('are looked at again only while another phone is still sending one', async () => {
    vi.useFakeTimers();
    try {
      server.climbVideos.mockResolvedValue([myRow({ state: 'PROCESSING' })]);
      onClimb();
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      expect(server.climbVideos).toHaveBeenCalledTimes(2);
      server.climbVideos.mockResolvedValue([myRow()]);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(server.climbVideos).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the videos of a climber', () => {
  const linkOf = (name: string, climb?: string) => ({ betaLink: reel(name, climb) }) as never;
  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, at) => row({ id: `video-${from + at}` }));
  const of = (userId: string) => renderHook(() => useUserVideos(userId, 2), { wrapper }).result;
  beforeEach(() => {
    phone.links.data = [linkOf('aaa')];
  });

  it.each([20, 30])(
    'reauthorizes a restricted shelf or grid with page size %i before showing any rows',
    async (limit) => {
      phone.links.data = [];
      const key = userVideosKey(1, 'kim', limit);
      for (const cachedKey of [key, [...key, 'restricted']]) {
        client.setQueryData(cachedKey, { pages: [[row({ id: 'old' })]], pageParams: [0] });
      }
      server.userVideos.mockResolvedValue([row({ id: 'public' })]);
      const { result } = renderHook(() => useUserVideos('kim', limit, true), { wrapper });
      expect(keys(result.current.items)).toEqual([]);
      await settled();
      expect(server.userVideos).toHaveBeenCalledWith('kim', limit, 0);
      expect(keys(result.current.items)).toEqual(['public']);
    },
  );

  it('hides cached restricted rows if the viewer cannot be reauthorized', async () => {
    phone.links.data = [];
    client.setQueryData([...userVideosKey(1, 'kim', 20), 'restricted'], {
      pages: [[row({ id: 'old' })]],
      pageParams: [0],
    });
    server.userVideos.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useUserVideos('kim', undefined, true), { wrapper });
    await settled();
    expect(result.current.hasError).toBe(true);
    expect(result.current.items).toEqual([]);
  });

  it('does not reuse a follower request already running for this profile', async () => {
    phone.links.data = [];
    server.userVideos.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce([row({ id: 'public' })]);
    const follower = renderHook(() => useUserVideos('kim'), { wrapper });
    const restricted = renderHook(() => useUserVideos('kim', undefined, true), { wrapper });
    expect(server.userVideos).toHaveBeenCalledTimes(2);
    follower.unmount();
    await waitFor(() => expect(keys(restricted.result.current.items)).toEqual(['public']));
  });

  it('come page by page, and the links after the last one', async () => {
    server.userVideos.mockImplementation(async (_user: string, limit: number, offset: number) =>
      page(offset, offset < 4 ? limit : 1),
    );
    const result = of('kim');
    await settled();
    expect(keys(result.current.items)).toEqual(['video-0', 'video-1']);
    act(() => {
      result.current.loadMore();
      result.current.loadMore();
    });
    await settled();
    // Two asks for the same end are one page.
    expect(server.userVideos.mock.calls).toEqual([
      ['kim', 2, 0],
      ['kim', 2, 2],
    ]);
    act(() => result.current.loadMore());
    await settled();
    expect(result.current.items).toHaveLength(6);
    expect(result.current.items.at(-1)?.kind).toBe('link');
    act(() => result.current.loadMore());
    expect([server.userVideos.mock.calls.length, phone.loadedLinks]).toEqual([3, 1]);
  });

  it('are one card for a send that is also a reel, on that climb and no other', async () => {
    phone.links.data = [linkOf('aaa', 'climb-1'), linkOf('aaa', 'climb-2')];
    server.userVideos.mockResolvedValue([row({ id: 'kims', linksElsewhere: [reel('aaa').link] })]);
    const result = of('kim');
    await settled();
    expect(
      result.current.items.map((item) => (item.kind === 'link' ? item.link.betaLink.climb_uuid : item.key)),
    ).toEqual(['kims', 'climb-2']);
  });

  it('go one page further, and no more, when a page of links all fold into videos', async () => {
    const folded = ['aaa', 'bbb', 'ccc'];
    server.userVideos.mockResolvedValue([row({ id: 'kims', linksElsewhere: folded.map((name) => reel(name).link) })]);
    const { result, rerender } = renderHook(() => useUserVideos('kim', 2), { wrapper });
    await settled();
    const pageComesIn = (...names: string[]) => {
      phone.isLoadingMore = true;
      rerender();
      phone.isLoadingMore = false;
      phone.links.data = [...(phone.links.data ?? []), ...names.map((name) => linkOf(name))];
      rerender();
    };
    act(() => result.current.loadMore());
    expect(phone.loadedLinks).toBe(1);
    pageComesIn('bbb');
    expect(phone.loadedLinks).toBe(2);
    pageComesIn('ccc');
    expect([phone.loadedLinks, keys(result.current.items)]).toEqual([2, ['kims']]);
    // The next time the end is reached it is one page again, and that one has a card.
    act(() => result.current.loadMore());
    pageComesIn('ddd');
    expect([phone.loadedLinks, result.current.items.length]).toEqual([3, 2]);
  });

  it("have this phone's own on top on their own page, and never on someone else's", async () => {
    phone.posts = [post()];
    const own = of('alex');
    const other = of('kim');
    await settled();
    expect(keys(own.current.items)[0]).toBe('video-1');
    expect(own.current.items).toHaveLength(2);
    expect(other.current.items).toHaveLength(1);
  });

  it('are only links, without a request, for whoever can not watch the rest', async () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    const result = of('kim');
    await settled();
    expect([result.current.items.length, result.current.isLoading, server.userVideos.mock.calls.length]).toEqual([
      1,
      false,
      0,
    ]);
    act(() => result.current.loadMore());
    expect(phone.loadedLinks).toBe(1);
  });

  it('go on to the links when a page does not come', async () => {
    server.userVideos.mockRejectedValue(new Error('offline'));
    const result = of('kim');
    await settled();
    expect([result.current.items.length, result.current.hasError]).toEqual([1, true]);
    act(() => result.current.loadMore());
    expect(phone.loadedLinks).toBe(1);
  });

  it('lose a reported link at once, on the climb it was reported on', () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    phone.links.data = [linkOf('aaa', 'climb-1'), linkOf('bbb', 'climb-2')];
    const result = of('kim');
    act(() => goneVideos.hide([linkId(reel('aaa', 'climb-1')), linkId(reel('bbb', 'climb-1'))]));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('bbb')]);
    act(() => goneVideos.show(linkId(reel('aaa', 'climb-1'))));
    expect(result.current.items).toHaveLength(2);
  });

  it('lose a video that was reported for good, on whichever climb it is', () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    phone.links.data = [linkOf('aaa', 'climb-1'), linkOf('bbb', 'climb-2')];
    const result = of('kim');
    act(() => goneVideos.hide([linkVideoId('https://instagram.com/p/bbb/?igsh=tracking')]));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('aaa')]);
  });

  it('have one on two climbs once, and still on the other when one of them was reported', () => {
    phone.access = { canPost: false, canWatch: false, isAsking: false };
    phone.links.data = [linkOf('aaa', 'climb-1'), linkOf('aaa', 'climb-2'), linkOf('bbb', 'climb-2')];
    const result = of('kim');
    const climbs = () =>
      result.current.items.map((item) => (item.kind === 'link' ? item.link.betaLink.climb_uuid : item.key));
    expect(climbs()).toEqual(['climb-1', 'climb-2']);
    act(() => goneVideos.hide([linkId(reel('aaa', 'climb-1'))]));
    expect(climbs()).toEqual(['climb-2', 'climb-2']);
    act(() => goneVideos.hide([linkVideoId(reel('aaa').link)]));
    expect(keys(result.current.items)).toEqual([expect.stringContaining('bbb')]);
  });
});
