import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';

// When a comp stream's last snapshot may be out of date (slice 7 of #8916):
// the comp runtime only lets go of a climber's link on a snapshot the stream
// sent since it last (re)subscribed.

type Sink = {
  next: (value: { data?: Record<string, CompLiveSnapshot | null> }) => void;
  error: (error: unknown) => void;
};

const ws = vi.hoisted(() => ({
  sinks: [] as Sink[],
  closedListeners: new Set<() => void>(),
  unsubscribed: 0,
}));

vi.mock('../../graphql/ws-client', () => ({
  getWsClient: () => ({
    subscribe: (_payload: unknown, sink: Sink) => {
      ws.sinks.push(sink);
      return () => {
        ws.unsubscribed += 1;
      };
    },
    on: (event: string, listener: () => void) => {
      if (event !== 'closed') {
        return () => {};
      }
      ws.closedListeners.add(listener);
      return () => ws.closedListeners.delete(listener);
    },
  }),
}));
vi.mock('../../graphql/ws-client-lifecycle', () => ({ subscribeWsClientDisposed: () => () => {} }));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ offlineMode: false }),
  subscribeConnectivity: () => () => {},
}));

import { COMP_STREAM_RETRY_FIRST_MS, openCompSnapshotStream } from '../comp-snapshot-stream';

function open() {
  const onStale = vi.fn();
  const onSnapshot = vi.fn();
  const close = openCompSnapshotStream({
    query: 'subscription',
    variables: { boardUuid: 'board-1' },
    field: 'boardComp',
    onSnapshot,
    onGone: vi.fn(),
    onError: vi.fn(),
    onStale,
  });
  return { onStale, onSnapshot, close };
}

const dropSocket = () => {
  for (const listener of ws.closedListeners) {
    listener();
  }
};

beforeEach(() => {
  ws.sinks = [];
  ws.closedListeners.clear();
  ws.unsubscribed = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('openCompSnapshotStream: stale snapshots', () => {
  it('says the last snapshot may be stale when the socket drops', () => {
    const { onStale, close } = open();
    expect(onStale).not.toHaveBeenCalled();
    dropSocket();
    expect(onStale).toHaveBeenCalledTimes(1);
    close();
  });

  it('says so when a failed stream reopens, and listens to the new socket only', () => {
    const { onStale, close } = open();
    ws.sinks[0].error(new Error('stream failed'));
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(ws.closedListeners.size).toBe(0);
    vi.advanceTimersByTime(COMP_STREAM_RETRY_FIRST_MS);
    expect(ws.sinks).toHaveLength(2);
    expect(ws.closedListeners.size).toBe(1);
    close();
  });

  it('says nothing once closed for good', () => {
    const { onStale, close } = open();
    close();
    dropSocket();
    expect(onStale).not.toHaveBeenCalled();
    expect(ws.unsubscribed).toBe(1);
    expect(ws.closedListeners.size).toBe(0);
  });
});
