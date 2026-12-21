// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BOARD_COMP_SUBSCRIPTION,
  COMP_LIVE_SUBSCRIPTION,
  GET_BOARD_COMP,
  type CompLiveSnapshot,
} from '@boardsesh/graphql/operations';
import type { CompSnapshotStreamOptions } from '../comp-snapshot-stream';

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

const streams = vi.hoisted(() => ({
  opened: [] as Array<CompSnapshotStreamOptions<string>>,
  closed: 0,
}));
vi.mock('../comp-snapshot-stream', () => ({
  openCompSnapshotStream: (options: CompSnapshotStreamOptions<string>) => {
    streams.opened.push(options);
    return () => {
      streams.closed += 1;
    };
  },
}));

import { useBoardComp, useCompLive } from '../use-comp-snapshots';

function snapshot(revision: number, lastSeq: number | null, serverTime = '2027-01-16T18:00:00.000Z'): CompLiveSnapshot {
  return {
    phase: 'live',
    liveCategoryUuid: null,
    revision,
    lastSeq,
    serverTime,
    lastCall: null,
    categories: [],
    comp: {
      uuid: 'comp-1',
      gymUuid: 'gym-1',
      boardUuid: 'board-1',
      boardName: 'Main wall',
      name: 'Winter ladder',
      description: null,
      registrationUrl: null,
      startsAt: null,
      status: 'live',
      categories: [],
    },
  };
}

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

beforeEach(() => {
  requestMock.mockReset();
  streams.opened = [];
  streams.closed = 0;
  vi.useRealTimers();
});

describe('useBoardComp', () => {
  it('paints the query answer, then follows the stream, ignoring older snapshots', async () => {
    requestMock.mockResolvedValue({ boardComp: snapshot(2, 5) });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });

    await waitFor(() => expect(result.current.snapshot?.revision).toBe(2));
    expect(requestMock).toHaveBeenCalledWith(GET_BOARD_COMP, { boardUuid: 'board-1' });
    expect(streams.opened).toHaveLength(1);
    expect(streams.opened[0]).toMatchObject({
      query: BOARD_COMP_SUBSCRIPTION,
      variables: { boardUuid: 'board-1' },
      field: 'boardComp',
    });

    act(() => streams.opened[0].onSnapshot(snapshot(2, 4), Date.now()));
    act(() => streams.opened[0].onSnapshot(snapshot(3, 0), Date.now()));
    await waitFor(() => expect(result.current.snapshot?.revision).toBe(3));
    expect(result.current.snapshot?.lastSeq).toBe(0);

    act(() => streams.opened[0].onSnapshot(snapshot(2, 9), Date.now()));
    act(() => streams.opened[0].onGone());
    await waitFor(() => expect(result.current.snapshot).toBeNull());
  });

  it('reads the server clock from the snapshot it keeps', async () => {
    requestMock.mockResolvedValue({ boardComp: null });
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const receivedAt = Date.parse('2027-01-16T18:00:00.000Z');
    act(() => streams.opened[0].onSnapshot(snapshot(1, null, '2027-01-16T18:00:04.000Z'), receivedAt));
    await waitFor(() => expect(result.current.serverClockOffsetMs).toBe(4_000));
    const now = Date.now();
    expect(result.current.serverNow()).toBeGreaterThanOrEqual(now + 4_000);
  });

  it('keeps a stream snapshot that lands while the first read is out', async () => {
    let answer: (value: unknown) => void = () => {};
    requestMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });

    act(() => streams.opened[0].onSnapshot(snapshot(8, 3), Date.now()));
    await act(async () => answer({ boardComp: snapshot(7, 9) }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.snapshot?.revision).toBe(8);
  });

  it('keeps a stream snapshot over a null read that was already out', async () => {
    let answer: (value: unknown) => void = () => {};
    requestMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });

    act(() => streams.opened[0].onSnapshot(snapshot(1, null), Date.now()));
    await act(async () => answer({ boardComp: null }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.snapshot?.revision).toBe(1);
  });

  it('is fresh only once its own stream answers, and stale again when the stream reopens', async () => {
    requestMock.mockResolvedValue({ boardComp: snapshot(2, 5) });
    const { queryClient, wrapper } = createWrapper();
    // A copy another screen cached hours ago is not this stream's answer.
    queryClient.setQueryData(['boardComp', 'board-1'], { snapshot: snapshot(1, 1), serverClockOffsetMs: 0 });
    const { result } = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });
    await waitFor(() => expect(result.current.snapshot?.revision).toBe(2));
    expect(result.current.fresh).toBe(false);

    act(() => streams.opened[0].onSnapshot(snapshot(3, 0), Date.now()));
    expect(result.current.fresh).toBe(true);
    act(() => streams.opened[0].onStale?.());
    expect(result.current.fresh).toBe(false);
    expect(result.current.snapshot?.revision).toBe(3);
    act(() => streams.opened[0].onGone());
    expect(result.current.fresh).toBe(true);
  });

  it('forgets freshness when the stream closes and reopens', () => {
    requestMock.mockResolvedValue({ boardComp: null });
    const { wrapper } = createWrapper();
    const { result, rerender } = renderHook(({ enabled }) => useBoardComp('board-1', { enabled }), {
      wrapper,
      initialProps: { enabled: true },
    });
    act(() => streams.opened[0].onSnapshot(snapshot(3, 0), Date.now()));
    expect(result.current.fresh).toBe(true);
    rerender({ enabled: false });
    expect(result.current.fresh).toBe(false);
    rerender({ enabled: true });
    expect(streams.opened).toHaveLength(2);
    expect(result.current.fresh).toBe(false);
  });

  it('opens nothing while the flag is off and closes the stream on unmount', () => {
    const { wrapper } = createWrapper();
    const off = renderHook(() => useBoardComp('board-1', { enabled: false }), { wrapper });
    expect(streams.opened).toHaveLength(0);
    expect(requestMock).not.toHaveBeenCalled();
    off.unmount();

    requestMock.mockResolvedValue({ boardComp: null });
    const on = renderHook(() => useBoardComp('board-1', { enabled: true }), { wrapper });
    expect(streams.opened).toHaveLength(1);
    on.unmount();
    expect(streams.closed).toBe(1);
  });
});

describe('useCompLive', () => {
  it('waits for the stream, then keeps the newest of stream and control answers', async () => {
    const { queryClient, wrapper } = createWrapper();
    const { result } = renderHook(() => useCompLive('comp-1', { enabled: true }), { wrapper });
    expect(result.current.isWaiting).toBe(true);
    expect(streams.opened[0]).toMatchObject({
      query: COMP_LIVE_SUBSCRIPTION,
      variables: { compUuid: 'comp-1' },
      field: 'compLive',
    });

    act(() => streams.opened[0].onSnapshot(snapshot(4, 10), Date.now()));
    await waitFor(() => expect(result.current.isWaiting).toBe(false));
    expect(result.current.snapshot?.revision).toBe(4);

    act(() => result.current.applySnapshot(snapshot(5, 10)));
    await waitFor(() => expect(result.current.snapshot?.revision).toBe(5));

    act(() => streams.opened[0].onSnapshot(snapshot(4, 12), Date.now()));
    const cached = queryClient.getQueryData<{ snapshot: CompLiveSnapshot | null }>(['compLive', 'comp-1']);
    expect(cached?.snapshot?.revision).toBe(5);
  });

  it('shows nothing once the server ends the stream', async () => {
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useCompLive('comp-1', { enabled: true }), { wrapper });
    act(() => streams.opened[0].onGone());
    await waitFor(() => expect(result.current.isWaiting).toBe(false));
    expect(result.current.snapshot).toBeNull();
  });
});
