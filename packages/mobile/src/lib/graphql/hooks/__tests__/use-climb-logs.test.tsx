// @vitest-environment jsdom
// useClimbLogs and useClimbLogsPreview read relevant logs on a climb. These
// pin what the list relies on: the filters go to the server, one page per
// request, a key per filter set and per viewer, network only, and an older
// server reads as "no rows" rather than as a broken sheet.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GET_CLIMB_LOGS } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  offlineAwareRequest: vi.fn(),
  signedIn: true,
  viewerId: 'viewer' as string | undefined,
}));

vi.mock('../../client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../offline-request', () => ({ offlineAwareRequest: mocks.offlineAwareRequest }));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.signedIn }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: mocks.viewerId, isLoading: false }),
}));

import { flattenClimbLogPages, useClimbLogs, useClimbLogsPreview } from '../use-climb-logs';
import {
  CLIMB_LOGS_PREVIEW_QUERY_KEY,
  CLIMB_LOGS_QUERY_KEY,
  climbLogsPreviewQueryKey,
  climbLogsQueryKey,
} from '../../query-keys';

type Page = { items: Array<{ uuid: string }>; cursor: string | null; hasMore: boolean };
const page = (uuids: string[], cursor: string | null = null): { climbLogs: Page } => ({
  climbLogs: { items: uuids.map((uuid) => ({ uuid })), cursor, hasMore: cursor !== null },
});

function createHarness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const ALL_OFF = { withNotes: false, sendsOnly: false, excludeFollowed: true };
const listArgs = (overrides: Partial<Parameters<typeof useClimbLogs>[0]> = {}) => ({
  boardName: 'kilter',
  climbUuid: 'c1' as string | null,
  ...ALL_OFF,
  enabled: true,
  ...overrides,
});

async function expectNoRequest() {
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(mocks.request).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockReset();
  mocks.signedIn = true;
  mocks.viewerId = 'viewer';
  mocks.request.mockResolvedValue(page(['log-1']));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('climb logs query keys', () => {
  it('have bare string roots, like the other follow-scoped keys', () => {
    expect(CLIMB_LOGS_QUERY_KEY).toBe('climbLogs');
    expect(CLIMB_LOGS_PREVIEW_QUERY_KEY).toBe('climbLogsPreview');
  });

  it('carry the viewer, the climb and everything the server filters on', () => {
    expect(
      climbLogsQueryKey('viewer', 'kilter', 'c1', {
        angle: 40,
        withNotes: true,
        sendsOnly: false,
        excludeFollowed: true,
      }),
    ).toEqual(['climbLogs', 'viewer', 'kilter', 'c1', 40, true, false, true]);
    expect(
      climbLogsQueryKey('viewer', 'kilter', 'c1', {
        angle: undefined,
        withNotes: false,
        sendsOnly: false,
        excludeFollowed: false,
      }),
    ).toEqual(['climbLogs', 'viewer', 'kilter', 'c1', null, false, false, false]);
  });

  it('give the preview no angle, so turning the board refetches nothing', () => {
    expect(climbLogsPreviewQueryKey('viewer', 'kilter', 'c1')).toEqual(['climbLogsPreview', 'viewer', 'kilter', 'c1']);
  });

  it.each([
    ['the viewer', ['other', 'kilter', 'c1', { angle: 40, ...ALL_OFF }]],
    ['the board', ['viewer', 'tension', 'c1', { angle: 40, ...ALL_OFF }]],
    ['the climb', ['viewer', 'kilter', 'c2', { angle: 40, ...ALL_OFF }]],
    ['the angle', ['viewer', 'kilter', 'c1', { angle: 45, ...ALL_OFF }]],
    ['no angle', ['viewer', 'kilter', 'c1', { angle: undefined, ...ALL_OFF }]],
    ['with notes', ['viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF, withNotes: true }]],
    ['sends only', ['viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF, sendsOnly: true }]],
    ['keeping followed climbers', ['viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF, excludeFollowed: false }]],
  ] as Array<[string, Parameters<typeof climbLogsQueryKey>]>)('change with %s', (_label, args) => {
    const base = climbLogsQueryKey('viewer', 'kilter', 'c1', { angle: 40, ...ALL_OFF });
    expect(climbLogsQueryKey(...args)).not.toEqual(base);
  });
});

describe('useClimbLogs', () => {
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
        excludeFollowed: true,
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
    const { result } = renderHook(() => useClimbLogs(listArgs({ excludeFollowed: false })), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    const { input } = mocks.request.mock.calls[0][1] as { input: Record<string, unknown> };
    expect('angle' in input).toBe(false);
    expect(input.excludeFollowed).toBe(false);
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
    ['there is no viewer id', {}, undefined],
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
    expect(result.current.data?.pages).toEqual([{ items: [], cursor: null, hasMore: false }]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it('lets every other failure through', async () => {
    mocks.request.mockRejectedValue(new Error('Network request failed'));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs()), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe('useClimbLogsPreview', () => {
  const previewArgs = { boardName: 'kilter', climbUuid: 'c1', enabled: true };

  it('drops both lists on sign-out even while the device retains the old ID', async () => {
    const { wrapper } = createHarness();
    const { result, rerender } = renderHook(
      () => ({ list: useClimbLogs(listArgs()), card: useClimbLogsPreview(previewArgs) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.data).toBeDefined());
    await waitFor(() => expect(result.current.card.data).toBeDefined());

    mocks.request.mockClear();
    mocks.signedIn = false;
    rerender();
    expect(result.current.list.data).toBeUndefined();
    expect(result.current.card.data).toBeUndefined();
    await expectNoRequest();
  });

  it('shares the preview and filtered reads on an immediate revisit by the same viewer only', async () => {
    const { wrapper } = createHarness();
    function useLists() {
      return [useClimbLogsPreview(previewArgs), useClimbLogs(listArgs()), useClimbLogs(listArgs({ withNotes: true }))];
    }
    const first = renderHook(useLists, { wrapper });
    await waitFor(() => expect(first.result.current.every((query) => query.isSuccess)).toBe(true));
    expect(mocks.request).toHaveBeenCalledTimes(3);
    first.unmount();
    const again = renderHook(useLists, { wrapper });
    expect(again.result.current.every((query) => !query.isFetching && query.isSuccess)).toBe(true);
    expect(mocks.request).toHaveBeenCalledTimes(3);
    mocks.viewerId = 'another';
    again.rerender();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(6));
  });

  it('hides spray rows during a new access check and after a denial', async () => {
    const { wrapper } = createHarness();
    const read = () => ({
      preview: useClimbLogsPreview({ ...previewArgs, boardName: 'spray' }),
      list: useClimbLogs(listArgs({ boardName: 'spray' })),
    });
    const first = renderHook(read, { wrapper });
    await waitFor(() => {
      expect(first.result.current.preview.data).toHaveLength(1);
      expect(first.result.current.list.data?.pages[0]?.items).toHaveLength(1);
    });
    first.unmount();

    let deny!: (reason: Error) => void;
    const check = new Promise((_, reject) => {
      deny = reject;
    });
    mocks.request.mockReturnValue(check);
    const { result } = renderHook(read, { wrapper });
    expect(result.current.preview.data).toBeUndefined();
    expect(result.current.list.data).toBeUndefined();
    expect(result.current.list.isLoading).toBe(true);
    await act(async () => deny(new Error('Access denied')));
    await waitFor(() => {
      expect(result.current.preview.isError).toBe(true);
      expect(result.current.list.isError).toBe(true);
    });
    expect(result.current.preview.data).toBeUndefined();
    expect(result.current.list.data).toBeUndefined();
  });

  it('rechecks a spray preview when a disabled drawer is still mounted', async () => {
    const { wrapper } = createHarness();
    const args = { ...previewArgs, boardName: 'spray' };
    const drawer = renderHook((enabled: boolean) => useClimbLogsPreview({ ...args, enabled }), {
      wrapper,
      initialProps: true,
    });
    await waitFor(() => expect(drawer.result.current.data).toHaveLength(1));
    drawer.rerender(false);
    mocks.request.mockResolvedValueOnce(page([]));
    const card = renderHook(() => useClimbLogsPreview(args), { wrapper });
    expect(card.result.current.data).toBeUndefined();
    await waitFor(() => expect(card.result.current.data).toEqual([]));
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });

  it('retains authorized spray rows while loading the next page', async () => {
    let resolvePage!: (value: ReturnType<typeof page>) => void;
    const pending = new Promise<ReturnType<typeof page>>((resolve) => {
      resolvePage = resolve;
    });
    mocks.request.mockResolvedValueOnce(page(['first'], 'next')).mockReturnValueOnce(pending);
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogs(listArgs({ boardName: 'spray' })), { wrapper });
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    expect(result.current.isFetchingNextPage).toBe(false);
    act(() => {
      void result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.isFetchingNextPage).toBe(true));
    expect(result.current.data?.pages[0]?.items).toEqual([{ uuid: 'first' }]);
    await act(async () => resolvePage(page(['second'])));
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
  });

  it('rechecks spray access on each visit and shares one request with the drawer', async () => {
    const { wrapper } = createHarness();
    const sprayArgs = { ...previewArgs, boardName: 'spray' };
    const drawer = renderHook(() => useClimbLogsPreview(sprayArgs), { wrapper });
    await waitFor(() => expect(drawer.result.current.data).toHaveLength(1));
    const card = renderHook(() => useClimbLogsPreview(sprayArgs), { wrapper });
    expect(card.result.current.data).toHaveLength(1);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    card.unmount();
    drawer.unmount();

    mocks.request.mockResolvedValue(page([]));
    const next = renderHook(() => useClimbLogsPreview(sprayArgs), { wrapper });
    await waitFor(() => expect(next.result.current.data).toEqual([]));
    expect(mocks.request).toHaveBeenCalledTimes(2);
  });

  it('asks for the newest six from everyone else, at every angle', async () => {
    mocks.request.mockResolvedValue(page(['log-1', 'log-2']));
    const { client, wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogsPreview(previewArgs), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.map((log) => log.uuid)).toEqual(['log-1', 'log-2']);
    expect(mocks.request).toHaveBeenCalledWith(GET_CLIMB_LOGS, {
      input: { boardType: 'kilter', climbUuid: 'c1', excludeFollowed: true, latestPerClimber: true, limit: 6 },
    });
    expect(mocks.offlineAwareRequest).not.toHaveBeenCalled();
    expect(client.getQueryData(['climbLogsPreview', 'viewer', 'kilter', 'c1'])).toBeDefined();
  });

  it('does not let retired capture flags disable a live preview', async () => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    mocks.request.mockResolvedValue(page(['log-1']));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogsPreview(previewArgs), { wrapper });
    await waitFor(() => expect(result.current.data?.map((log) => log.uuid)).toEqual(['log-1']));
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it.each([
    ['the caller turns it off', { enabled: false }, 'viewer'],
    ['there is no climb', { climbUuid: null }, 'viewer'],
    ['there is no viewer id', {}, undefined],
  ] as const)('stays silent when %s', async (_label, overrides, viewerId) => {
    mocks.viewerId = viewerId;
    const { wrapper } = createHarness();
    renderHook(() => useClimbLogsPreview({ ...previewArgs, ...overrides }), { wrapper });
    await expectNoRequest();
  });

  it('reads a server that does not know the field as no rows', async () => {
    mocks.request.mockRejectedValue(new Error('Cannot query field "climbLogs" on type "Query".'));
    const { wrapper } = createHarness();
    const { result } = renderHook(() => useClimbLogsPreview(previewArgs), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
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
