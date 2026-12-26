// @vitest-environment jsdom
// A like or a reply on a log has to read the same everywhere that log is drawn:
// the Climbers card, the Everyone list at each filter, "Climb like you", the
// thread and the climber's own Logbook card. One mutation, every cache.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  InfiniteQueryObserver,
  notifyManager,
  QueryClient,
  QueryClientProvider,
  type InfiniteData,
} from '@tanstack/react-query';
import { ADD_COMMENT, VOTE } from '@boardsesh/graphql/operations';
import type { LogbookEntry } from '@boardsesh/board-react';
import { climbLogsLikeMeQueryKey, climbLogsQueryKey } from '../../query-keys';
import type { ClimbLogsPage } from '../use-climb-logs';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../local-user-id', () => ({ readLocalUserId: async () => 'me' }));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'me', isLoading: false }),
}));
vi.mock('../use-followed-authors', () => ({ useToggleAuthorFollow: () => ({ mutateAsync: vi.fn() }) }));

import { useAddComment, useVote } from '../use-social';
import { patchTickSocial } from '../tick-social-cache';

const FILTERS = { angle: undefined, withNotes: false, sendsOnly: false };
const LIST = climbLogsQueryKey('me', 'kilter', 'c1', FILTERS);
const NOTED = climbLogsQueryKey('me', 'kilter', 'c1', { ...FILTERS, withNotes: true });
const LIKE_ME = climbLogsLikeMeQueryKey('me', 'kilter', 'c1', FILTERS);
const LOGBOOK = ['logbook', 'kilter', 'c1'];

function row(uuid: string, counts: Partial<ClimbLogsPage['items'][number]> = {}): ClimbLogsPage['items'][number] {
  return {
    uuid,
    userId: `user-${uuid}`,
    climbUuid: 'c1',
    angle: 40,
    isMirror: false,
    status: 'send',
    attemptCount: 1,
    comment: '',
    climbedAt: '2026-06-01T12:00:00',
    upvotes: 2,
    userVote: 0,
    commentCount: 1,
    ...counts,
  };
}
const page = (...items: ClimbLogsPage['items']): ClimbLogsPage => ({ items, cursor: null, hasMore: false });

function createHarness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  client.setQueryData(LIST, { pages: [page(row('a')), page(row('b'))], pageParams: [null, 'next'] });
  client.setQueryData(NOTED, { pages: [page(row('b'))], pageParams: [null] });
  client.setQueryData(LIKE_ME, page(row('b')));
  client.setQueryData(LOGBOOK, [{ uuid: 'b', upvotes: 2, downvotes: 0, commentCount: 1 }]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

function countsEverywhere(client: QueryClient, uuid: string) {
  const listed = (key: readonly unknown[]) =>
    client
      .getQueryData<InfiniteData<ClimbLogsPage>>(key)
      ?.pages.flatMap((entry) => entry.items)
      .find((log) => log.uuid === uuid);
  const ranked = client.getQueryData<ClimbLogsPage>(LIKE_ME)?.items.find((log) => log.uuid === uuid);
  const own = client.getQueryData<LogbookEntry[]>(LOGBOOK)?.find((entry) => entry.uuid === uuid);
  return [listed(LIST), listed(NOTED), ranked, own].map((log) => [log?.upvotes, log?.commentCount]);
}
const vote = (overrides: Record<string, unknown> = {}) => ({
  vote: { entityType: 'tick', entityId: 'b', upvotes: 3, downvotes: 0, voteScore: 3, userVote: 1, ...overrides },
});

beforeEach(() => {
  request.mockReset();
});

describe('a like on a log', () => {
  it('reads the same in every list that shows the log, and leaves the other logs alone', async () => {
    request.mockResolvedValue(vote());
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useVote(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entityType: 'tick', entityId: 'b', value: 1, wantVoted: true });
    });

    expect(countsEverywhere(client, 'b')).toEqual([
      [3, 1],
      [3, 1],
      [3, 1],
      [3, 1],
    ]);
    const list = client.getQueryData<InfiniteData<ClimbLogsPage>>(LIST);
    expect(list?.pages[1].items[0].userVote).toBe(1);
    expect(list?.pages[0].items[0]).toMatchObject({ upvotes: 2, userVote: 0 });
    // The meaning of the tap is for this phone only.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(VOTE, { input: { entityType: 'tick', entityId: 'b', value: 1 } });
  });

  it('is sent once more when a stale heart made the server take a like away', async () => {
    // Already liked on another phone: the first request removes it, the second puts it back.
    request.mockResolvedValueOnce(vote({ upvotes: 2, userVote: 0 })).mockResolvedValueOnce(vote());
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useVote(), { wrapper });
    let summary: { userVote: number } | undefined;
    await act(async () => {
      summary = await result.current.mutateAsync({ entityType: 'tick', entityId: 'b', value: 1, wantVoted: true });
    });

    expect(request).toHaveBeenCalledTimes(2);
    expect(summary?.userVote).toBe(1);
    expect(countsEverywhere(client, 'b')[0]).toEqual([3, 1]);
  });

  it('does not chase a server that keeps disagreeing', async () => {
    request.mockResolvedValue(vote({ userVote: 0 }));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useVote(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entityType: 'tick', entityId: 'b', value: 1, wantVoted: true });
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('keeps the logbook rows as old as they were, so they are still refreshed when due', async () => {
    request.mockResolvedValue(vote());
    const { client, wrapper } = createHarness();
    client.setQueryData(LOGBOOK, client.getQueryData(LOGBOOK), { updatedAt: 1_000 });
    const { result } = renderHook(() => useVote(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entityType: 'tick', entityId: 'b', value: 1 });
    });
    expect(client.getQueryState(LOGBOOK)?.dataUpdatedAt).toBe(1_000);
  });

  it('puts no counts on a row from a server that serves none', async () => {
    request.mockResolvedValue(vote());
    const { client, wrapper } = createHarness();
    const { upvotes: _upvotes, userVote: _userVote, commentCount: _commentCount, ...older } = row('b');
    client.setQueryData(LIST, { pages: [page(older)], pageParams: [null] });
    const { result } = renderHook(() => useVote(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ entityType: 'tick', entityId: 'b', value: 1 });
    });
    expect(client.getQueryData<InfiniteData<ClimbLogsPage>>(LIST)?.pages[0].items[0]).toEqual(older);
  });
});

describe('what a like leaves alone', () => {
  const like = (client: QueryClient) => patchTickSocial(client, 'b', { upvotes: 3, downvotes: 0, userVote: 1 });

  it('does not touch a list the log is not in', () => {
    const { client } = createHarness();
    const elsewhere = climbLogsQueryKey('me', 'kilter', 'c2', FILTERS);
    const otherLogbook = ['logbook', 'kilter', 'c2'];
    client.setQueryData(elsewhere, { pages: [page(row('a'))], pageParams: [null] }, { updatedAt: 1_000 });
    client.setQueryData(otherLogbook, [{ uuid: 'a', upvotes: 2 }], { updatedAt: 1_000 });
    const before = [elsewhere, otherLogbook].map((key) => client.getQueryState(key));

    like(client);
    [elsewhere, otherLogbook].forEach((key, index) => expect(client.getQueryState(key)).toBe(before[index]));
  });

  it('keeps a list as old as it was, and due for a refresh when it was', async () => {
    const { client } = createHarness();
    for (const key of [LIST, LIKE_ME, LOGBOOK]) {
      client.setQueryData(key, client.getQueryData(key), { updatedAt: 1_000 });
      await client.invalidateQueries({ queryKey: key });
    }
    like(client);
    expect(countsEverywhere(client, 'b')[0]).toEqual([3, 1]);
    for (const key of [LIST, LIKE_ME, LOGBOOK]) {
      expect(client.getQueryState(key)).toMatchObject({ dataUpdatedAt: 1_000, isInvalidated: true });
    }
  });
});

describe('a like or reply while a list is still loading', () => {
  type PageAnswer = (page: ClimbLogsPage) => void;

  /** The list on screen, against a server whose answers land when the test says so. */
  function watchList(client: QueryClient, key: readonly unknown[] = LIST) {
    const answers: PageAnswer[] = [];
    const fetchPage = vi.fn(() => new Promise<ClimbLogsPage>((resolve) => answers.push(resolve)));
    const observer = new InfiniteQueryObserver(client, {
      queryKey: key,
      queryFn: fetchPage,
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage: ClimbLogsPage) => lastPage.cursor ?? undefined,
      staleTime: Infinity,
    });
    const drawn: Array<number | undefined> = [];
    // Told the way `useInfiniteQuery` is told, and reading what a render reads.
    observer.subscribe(
      notifyManager.batchCalls(() => {
        const { data } = observer.getCurrentResult();
        drawn.push(data?.pages.flatMap(({ items }) => items).find(({ uuid }) => uuid === 'b')?.upvotes ?? undefined);
      }),
    );
    return { answers, fetchPage, observer, drawn };
  }

  it('goes into the first answer when that was read before the like, with no second request', async () => {
    const { client } = createHarness();
    client.removeQueries({ queryKey: LIST });
    const list = watchList(client);
    expect(list.fetchPage).toHaveBeenCalledTimes(1);

    patchTickSocial(client, 'b', { upvotes: 3, userVote: 1 });
    await act(async () => list.answers[0](page(row('a'), row('b'))));

    expect(countsEverywhere(client, 'b')[0]).toEqual([3, 1]);
    // The old number is not drawn on the way.
    await waitFor(() => expect(list.drawn).toContain(3));
    expect(list.drawn).not.toContain(2);
    expect(list.fetchPage).toHaveBeenCalledTimes(1);
  });

  it('leaves the next page to load, and is still there when it lands', async () => {
    const { client } = createHarness();
    client.setQueryData(LIST, { pages: [{ ...page(row('a'), row('b')), cursor: 'next' }], pageParams: [null] });
    const list = watchList(client);
    void list.observer.fetchNextPage();
    await waitFor(() => expect(list.answers).toHaveLength(1));

    patchTickSocial(client, 'b', { upvotes: 3, userVote: 1 });
    expect(client.getQueryState(LIST)?.fetchStatus).toBe('fetching');
    expect(countsEverywhere(client, 'b')[0]).toEqual([3, 1]);
    await act(async () => list.answers[0](page(row('c'))));

    const pages = client.getQueryData<InfiniteData<ClimbLogsPage>>(LIST)?.pages;
    expect(pages?.map(({ items }) => items.map(({ uuid, upvotes }) => [uuid, upvotes]))).toEqual([
      [
        ['a', 2],
        ['b', 3],
      ],
      [['c', 2]],
    ]);
    // One request for the page, none for the like.
    expect(list.fetchPage).toHaveBeenCalledTimes(1);
  });

  it("is written once: a later refresh is the server's word again", async () => {
    const { client } = createHarness();
    client.removeQueries({ queryKey: LIST });
    const list = watchList(client);
    patchTickSocial(client, 'b', { upvotes: 3, userVote: 1 });
    await act(async () => list.answers[0](page(row('b'))));
    void list.observer.refetch();
    await waitFor(() => expect(list.answers).toHaveLength(2));
    await act(async () => list.answers[1](page(row('b', { upvotes: 9 }))));
    expect(countsEverywhere(client, 'b')[0]).toEqual([9, 1]);
  });

  it.each([
    ['from before the reply', 1],
    ['that counts the reply already', 2],
  ])('does not count a reply twice, or lose it, in an answer %s', async (_label, commentCount) => {
    const { client } = createHarness();
    client.removeQueries({ queryKey: LIST });
    const list = watchList(client);
    patchTickSocial(client, 'b', { addedReplies: 1 });
    await act(async () => list.answers[0](page(row('b', { commentCount }))));
    expect(countsEverywhere(client, 'b')[0]).toEqual([2, 2]);
  });

  it.each([
    ['without it already', 0],
    ['with it still', 1],
  ])('takes a reply off once in an answer %s', async (_when, commentCount) => {
    const { client } = createHarness();
    client.removeQueries({ queryKey: LIST });
    const list = watchList(client);
    patchTickSocial(client, 'b', { addedReplies: -1 });
    await act(async () => list.answers[0](page(row('b', { commentCount }))));
    expect(countsEverywhere(client, 'b')[0][1]).toBe(0);
  });
});

describe('a reply that went', () => {
  it('takes one off everywhere the log is counted', () => {
    const { client } = createHarness();
    patchTickSocial(client, 'b', { addedReplies: -1 });
    expect(countsEverywhere(client, 'b').map(([, replies]) => replies)).toEqual([0, 0, 0, 0]);
  });
});

describe('a reply on a log', () => {
  const reply = { entityType: 'tick', entityId: 'b', body: 'Did the heel stay on?' } as const;

  it('is asked for again, and left to whoever sends it to count', async () => {
    request.mockResolvedValue({ addComment: { uuid: 'reply-1' } });
    const { client, wrapper } = createHarness();
    client.setQueryData(['comments', 'tick', 'b', 'thread'], { pages: [] });
    const { result } = renderHook(() => useAddComment(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(reply);
    });

    expect(request).toHaveBeenCalledWith(ADD_COMMENT, { input: reply });
    expect(client.getQueryState(['comments', 'tick', 'b', 'thread'])?.isInvalidated).toBe(true);
    expect(countsEverywhere(client, 'b')[0]).toEqual([2, 1]);
  });

  it('counts nothing when it was not saved', async () => {
    request.mockRejectedValue(new Error('no signal'));
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useAddComment(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(reply).catch(() => {});
    });
    expect(countsEverywhere(client, 'b')[0]).toEqual([2, 1]);
  });
});
