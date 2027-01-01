// @vitest-environment jsdom
// useClimbLogs and useLikeMeClimbLogs read everyone's logs on a climb. These pin
// what the card and the list rely on: always everybody, the filters go to the
// server, one page per request, a key per filter set and per viewer, network
// only, and an older server gets a document it knows, once, and never an error.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GET_CLIMB_LOGS, GET_CLIMB_LOGS_WITHOUT_SOCIAL } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  offlineAwareRequest: vi.fn(),
  viewerId: 'viewer' as string | undefined,
}));

vi.mock('../../client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../offline-request', () => ({ offlineAwareRequest: mocks.offlineAwareRequest }));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: mocks.viewerId, isLoading: false }),
}));

import { flattenClimbLogPages, useClimbLogs, useLikeMeClimbLogs } from '../use-climb-logs';
import { climbLogsSupport, rememberClimbLogsSupport, resetClimbLogsSupportForTests } from '../climb-logs-support';
import { CLIMB_LOGS_QUERY_KEY, climbLogsLikeMeQueryKey, climbLogsQueryKey } from '../../query-keys';

type Page = { items: Array<{ uuid: string }>; cursor: string | null; hasMore: boolean };
const page = (uuids: string[], cursor: string | null = null): { climbLogs: Page } => ({
  climbLogs: { items: uuids.map((uuid) => ({ uuid })), cursor, hasMore: cursor !== null },
});

function createHarness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const ALL_OFF = { withNotes: false, sendsOnly: false };
const listArgs = (overrides: Partial<Parameters<typeof useClimbLogs>[0]> = {}) => ({
  boardName: 'kilter',
  climbUuid: 'c1' as string | null,
  ...ALL_OFF,
  isAuthenticated: true,
  enabled: true,
  ...overrides,
});

async function expectNoRequest() {
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.request).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  resetClimbLogsSupportForTests();
  mocks.viewerId = 'viewer';
  mocks.request.mockResolvedValue(page(['log-1']));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('climb logs query keys', () => {
  it('carry the viewer, the climb and everything the server filters on, under one root', () => {
    expect(CLIMB_LOGS_QUERY_KEY).toBe('climbLogs');
    expect(climbLogsQueryKey('viewer', 'kilter', 'c1', { angle: 40, withNotes: true, sendsOnly: false })).toEqual([
      'climbLogs',
      'viewer',
      'kilter',
      'c1',
      40,
      true,
      false,
    ]);
    expect(climbLogsQueryKey('viewer', 'kilter', 'c1', { angle: undefined, ...ALL_OFF })).toEqual([
      'climbLogs',
      'viewer',
      'kilter',
      'c1',
      null,
      false,
      false,
    ]);
  });

  it('keep the ranked answer apart from the list, under the same root so a like reaches both', () => {
    const filters = { angle: undefined, ...ALL_OFF };
    const list = climbLogsQueryKey('viewer', 'kilter', 'c1', filters);
    const ranked = climbLogsLikeMeQueryKey('viewer', 'kilter', 'c1', filters);
    expect(ranked).not.toEqual(list);
    expect(ranked[0]).toBe(list[0]);
  });

  it.each([
    ['the viewer', ['other', 'kilter', 'c1', { angle: 40, ...ALL_OFF }]],
    ['the board', ['viewer', 'tension', 'c1', { angle: 40, ...ALL_OFF }]],
    ['the climb', ['viewer', 'kilter', 'c2', { angle: 40, ...ALL_OFF }]],
    ['the angle', ['viewer', 'kilter', 'c1', { angle: 45, ...ALL_OFF }]],
    ['no angle', ['viewer', 'kilter', 'c1', { angle: undefined, ...ALL_OFF }]],
    ['with notes', ['viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF, withNotes: true }]],
    ['sends only', ['viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF, sendsOnly: true }]],
  ] as Array<[string, Parameters<typeof climbLogsQueryKey>]>)('change with %s', (_label, args) => {
    const base = climbLogsQueryKey('viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF });
    expect(climbLogsQueryKey(...args)).not.toEqual(base);
  });
});

describe('useClimbLogs', () => {
  it('shares three card reads across an immediate revisit by the same viewer only', async () => {
    const { wrapper } = createHarness();
    function useCard() {
      return [useClimbLogs(listArgs()), useClimbLogs(listArgs({ withNotes: true })), useLikeMeClimbLogs(listArgs())];
    }
    const first = renderHook(useCard, { wrapper });
    await waitFor(() => expect(first.result.current.every((query) => query.isSuccess)).toBe(true));
    expect(mocks.request).toHaveBeenCalledTimes(3);
    first.unmount();
    const again = renderHook(useCard, { wrapper });
    expect(again.result.current.every((query) => !query.isFetching && query.isSuccess)).toBe(true);
    expect(mocks.request).toHaveBeenCalledTimes(3);
    mocks.viewerId = 'another';
    again.rerender();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(6));
  });

  it('asks the server directly for one row per climber, a page of 20', async () => {
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs({ angle: 40, withNotes: true })), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request).toHaveBeenCalledWith(GET_CLIMB_LOGS, {
      input: {
        boardType: 'kilter',
        climbUuid: 'c1',
        angle: 40,
        withNotes: true,
        sendsOnly: false,
        latestPerClimber: true,
        limit: 20,
        cursor: null,
      },
    });
    // Never the offline interceptor: there is no local copy of these logs to read.
    expect(mocks.offlineAwareRequest).not.toHaveBeenCalled();
  });

  it('leaves the angle out of the request when every angle is wanted', async () => {
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    const { input } = mocks.request.mock.calls[0][1] as { input: Record<string, unknown> };
    expect('angle' in input).toBe(false);
  });

  // The rule the whole card hangs on: 84% of active climbers follow nobody.
  it('never asks the server to leave out the people the viewer follows', async () => {
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    const { input } = mocks.request.mock.calls[0][1] as { input: Record<string, unknown> };
    expect('excludeFollowed' in input).toBe(false);
  });

  it('never sends the signed-out request, even if an id lingers during sign-out', () => {
    mocks.viewerId = 'viewer';
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs({ isAuthenticated: false })), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(mocks.request).not.toHaveBeenCalled();
    expect(client.getQueryCache().getAll()[0].queryKey).not.toContain('viewer');
  });

  it('pages with the cursor the server handed back, one page per call', async () => {
    mocks.request.mockResolvedValueOnce(page(['log-1', 'log-2'], 'cursor-1')).mockResolvedValueOnce(page(['log-3']));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));

    await act(async () => {
      await result.current.fetchNextPage();
    });

    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect((mocks.request.mock.calls[1][1] as { input: { cursor: string } }).input.cursor).toBe('cursor-1');
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    expect(flattenClimbLogPages(result.current.data?.pages).map((log) => log.uuid)).toEqual([
      'log-1',
      'log-2',
      'log-3',
    ]);
  });

  it('has no next page when the server says there is none, whatever cursor it sent', async () => {
    mocks.request.mockResolvedValue({ climbLogs: { items: [{ uuid: 'log-1' }], cursor: 'stray', hasMore: false } });
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.hasNextPage).toBe(false);
  });

  it.each([
    ['the caller turns it off', { enabled: false }, 'viewer'],
    ['there is no climb', { climbUuid: null }, 'viewer'],
    ['the signed-in account id is not known yet', {}, undefined],
  ] as const)('stays silent when %s', async (_label, overrides, viewerId) => {
    mocks.viewerId = viewerId;
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs(overrides)), { wrapper });

    await expectNoRequest();
    // A disabled query is `pending` forever, so "loading" has to come from `isLoading`.
    expect(result.current.isLoading).toBe(false);
  });

  it('reads a server that does not know the field as no rows, not as an error', async () => {
    mocks.request.mockRejectedValue(new Error('Cannot query field "climbLogs" on type "Query".'));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages).toEqual([{ items: [], cursor: null, hasMore: false, unsupported: true }]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('lets every other failure through', async () => {
    mocks.request.mockRejectedValue(new Error('Network request failed'));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe('useLikeMeClimbLogs', () => {
  it('asks for the ranking on its own, with no cursor', async () => {
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useLikeMeClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mocks.request).toHaveBeenCalledWith(GET_CLIMB_LOGS, {
      input: {
        boardType: 'kilter',
        climbUuid: 'c1',
        withNotes: false,
        sendsOnly: false,
        latestPerClimber: true,
        likeMe: true,
        limit: 50,
      },
    });
  });

  it.each([
    ['signed out', { isAuthenticated: false }, 'viewer'],
    ['on a spray wall', { boardName: 'spray' }, 'viewer'],
    ['before the section is on screen', { enabled: false }, 'viewer'],
    ['before the account id is known', {}, undefined],
  ] as const)('is never sent %s', async (_label, overrides, viewerId) => {
    mocks.viewerId = viewerId;
    const { wrapper } = createHarness();
    renderHook(() => useLikeMeClimbLogs(listArgs(overrides)), { wrapper });
    await expectNoRequest();
  });

  it('leaves the list alone when it fails', async () => {
    mocks.request.mockImplementation((_document: unknown, variables: { input: { likeMe?: boolean } }) =>
      variables.input.likeMe ? Promise.reject(new Error('timed out')) : Promise.resolve(page(['log-1'])),
    );
    const { wrapper } = createHarness();
    const { result } = renderHook(() => ({ list: useClimbLogs(listArgs()), ranked: useLikeMeClimbLogs(listArgs()) }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.ranked.isError).toBe(true));
    await waitFor(() => expect(result.current.list.data?.pages[0].items).toHaveLength(1));
    // An ordinary failure says nothing about what the server knows.
    expect(climbLogsSupport()).toBe('social');
  });
});

describe('a server from before likes and replies', () => {
  const refuses = (message: string) => (document: unknown) =>
    document === GET_CLIMB_LOGS ? Promise.reject(new Error(message)) : Promise.resolve(page(['log-1']));
  const documentsSent = () => mocks.request.mock.calls.map(([document]) => document as unknown);

  it.each([
    ['upvotes', 'Cannot query field "upvotes" on type "ClimbLogItem".'],
    ['sharedSends', 'Cannot query field "sharedSends" on type "ClimbLogItem".'],
    ['climberCount', 'Cannot query field "climberCount" on type "ClimbLogsResult".'],
    ['an escaped field name', '{"errors":[{"message":"Cannot query field \\"userVote\\" on type \\"X\\"."}]}'],
  ])('that refuses %s is asked again with the older document', async (_label, message) => {
    mocks.request.mockImplementation(refuses(message));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0].items.map((log) => log.uuid)).toEqual(['log-1']);
    expect(documentsSent()).toEqual([GET_CLIMB_LOGS, GET_CLIMB_LOGS_WITHOUT_SOCIAL]);
  });

  it('is asked the newer document once, not once per climb', async () => {
    mocks.request.mockImplementation(refuses('Cannot query field "upvotes" on type "ClimbLogItem".'));
    const { wrapper } = createHarness();
    const { result, rerender } = renderHook(({ climbUuid }) => useClimbLogs(listArgs({ climbUuid })), {
      wrapper,
      initialProps: { climbUuid: 'c1' },
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    rerender({ climbUuid: 'c2' });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(3));

    expect(documentsSent().filter((document) => document === GET_CLIMB_LOGS)).toHaveLength(1);
  });

  it('is never asked for a ranking it does not have', async () => {
    rememberClimbLogsSupport('basic');
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useLikeMeClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.data?.items).toEqual([]));
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('is asked again after a while: a deploy can land while the app stays open', () => {
    rememberClimbLogsSupport('basic', 1_000);
    expect(climbLogsSupport(1_000 + 14 * 60_000)).toBe('basic');
    expect(climbLogsSupport(1_000 + 15 * 60_000)).toBe('social');
  });
});

describe('flattenClimbLogPages', () => {
  const pageOf = (uuids: string[]) =>
    page(uuids).climbLogs as Parameters<typeof flattenClimbLogPages>[0] extends readonly (infer TPage)[] | undefined
      ? TPage
      : never;

  it('joins the pages in order', () => {
    expect(flattenClimbLogPages([pageOf(['a', 'b']), pageOf(['c'])]).map((log) => log.uuid)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a log that shows up on two pages once, where it first appeared', () => {
    expect(flattenClimbLogPages([pageOf(['a', 'b']), pageOf(['b', 'c'])]).map((log) => log.uuid)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('is empty before the first page lands', () => {
    expect(flattenClimbLogPages(undefined)).toEqual([]);
  });
});
