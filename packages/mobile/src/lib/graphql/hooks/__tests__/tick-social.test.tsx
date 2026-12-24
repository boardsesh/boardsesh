// @vitest-environment jsdom
// A like or a reply on a log has to read the same everywhere that log is drawn:
// the Climbers card, the Everyone list at each filter, "Climb like you", the
// thread and the climber's own Logbook card. One mutation, every cache.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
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

describe('a reply on a log', () => {
  const reply = { entityType: 'tick', entityId: 'b', body: 'Did the heel stay on?' } as const;

  it('adds one everywhere the log is counted', async () => {
    request.mockResolvedValue({ addComment: { uuid: 'reply-1' } });
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useAddComment(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(reply);
    });

    expect(request).toHaveBeenCalledWith(ADD_COMMENT, { input: reply });
    expect(countsEverywhere(client, 'b')).toEqual([
      [2, 2],
      [2, 2],
      [2, 2],
      [2, 2],
    ]);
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
