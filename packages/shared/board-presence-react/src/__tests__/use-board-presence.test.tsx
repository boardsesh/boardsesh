import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import type {
  BoardConnectionHolder,
  BoardLayersSnapshot,
  BoardPresenceClimb,
  BoardPresenceEvent,
  BoardPresenceStats,
} from '@boardsesh/shared-schema';
import { isBoardReadDenied, useBoardPresence } from '../use-board-presence';
import {
  BoardPresenceProvider,
  useBoardPresenceActions,
  useBoardPresenceCurrent,
  useBoardPresenceFeed,
  useBoardPresenceHasClimb,
  useBoardPresenceWallClimb,
  useBoardPresenceClearedClimbUuid,
  useBoardPresenceClient,
} from '../board-presence-provider';
import type { BoardPresenceClient } from '../types';
import { useBoardHistoryPagination } from '../use-board-history-pagination';
import { useBoardClimbRecentSenders } from '../use-board-climb-recent-senders';
import { BOARD_HISTORY_WINDOW_MS } from '@boardsesh/board-presence';

// What the shared graphql-client subscribe wrapper hands an error sink: an
// Error carrying the server's GraphQL errors (`GraphQLOperationError`).
const graphqlOperationError = (code: string, message: string) =>
  Object.assign(new Error(message), {
    name: 'GraphQLOperationError',
    extensions: { code },
    graphqlErrors: [{ message, extensions: { code } }],
  });
const NOT_FOUND_ERROR = graphqlOperationError('NOT_FOUND', 'Board not found');
const RATE_LIMITED_ERROR = graphqlOperationError('RATE_LIMITED', 'Rate limit exceeded. Try again in 30 seconds.');

// Build a BoardPresenceClimb with only the fields the reducer/hook care about.
const TEST_NOW = Date.parse('2026-11-24T12:00:00.000Z');

const climb = (climbUuid: string, seq: number, overrides: Partial<BoardPresenceClimb> = {}): BoardPresenceClimb => ({
  climbUuid,
  seq,
  sentAt: new Date(TEST_NOW - 1_000_000 + seq * 1000).toISOString(),
  name: `Climb ${climbUuid}`,
  angle: 40,
  ...overrides,
});

const setEvent = (presenceClimb: BoardPresenceClimb): BoardPresenceEvent => ({
  __typename: 'BoardClimbSet',
  climb: presenceClimb,
});

const clearEvent = (seq: number): BoardPresenceEvent => ({
  __typename: 'BoardClimbCleared',
  clearedAt: new Date(TEST_NOW - 1_000_000 + seq * 1000).toISOString(),
  seq,
});

const emptyStats: BoardPresenceStats = {
  climbsSentCount: 0,
  distinctClimbersCount: 0,
  hardestGrade: null,
  topGrade: null,
  lastSentAt: null,
};

const statsEvent = (seq: number, stats: Partial<BoardPresenceStats>): BoardPresenceEvent => ({
  __typename: 'BoardStatsUpdated',
  stats: { ...emptyStats, ...stats },
  seq,
});

const holder = (overrides: Partial<BoardConnectionHolder> = {}): BoardConnectionHolder => ({
  userId: 'user-1',
  displayName: 'Climber',
  avatarUrl: null,
  lastSentAt: null,
  ...overrides,
});

const connectionEvent = (seq: number, nextHolder: BoardConnectionHolder | null): BoardPresenceEvent => ({
  __typename: 'BoardConnectionChanged',
  holder: nextHolder,
  seq,
});

type Deferred<T> = {
  promise: Promise<T>;
  reject: (reason: unknown) => void;
  resolve: (value: T) => void;
  settled: boolean;
};
function deferred<T>(): Deferred<T> {
  const target: Deferred<T> = {
    promise: Promise.resolve(undefined as T),
    reject: () => {},
    resolve: () => {},
    settled: false,
  };
  const promise = new Promise<T>((res, rej) => {
    target.resolve = (value) => {
      if (target.settled) {
        return;
      }
      target.settled = true;
      res(value);
    };
    target.reject = (reason) => {
      if (target.settled) {
        return;
      }
      target.settled = true;
      rej(reason);
    };
  });
  target.promise = promise;
  return target;
}

function pushDeferred<T>(map: Map<number, Array<Deferred<T>>>, boardId: number): Deferred<T> {
  const next = deferred<T>();
  const entries = map.get(boardId);
  if (entries) {
    entries.push(next);
  } else {
    map.set(boardId, [next]);
  }
  return next;
}

function nextPendingDeferred<T>(map: Map<number, Array<Deferred<T>>>, boardId: number): Deferred<T> {
  const existing = map.get(boardId)?.find((entry) => !entry.settled);
  return existing ?? pushDeferred(map, boardId);
}

// A controllable fake client. `emit` pushes a live event to the current
// subscriber; the recent-climbs / stats fetches return a per-board deferred so a
// test can interleave a live event before the backfill lands AND resolve a
// superseded board's fetch independently (exercising the stale-board guard).
function makeClient() {
  let onEvent: ((event: BoardPresenceEvent) => void) | null = null;
  let onError: ((err: unknown) => void) | null = null;
  let onComplete: (() => void) | null = null;
  const unsubscribe = vi.fn();
  let subscribedBoardId: number | null = null;

  const recentByBoard = new Map<number, Array<Deferred<BoardPresenceClimb[]>>>();
  const statsByBoard = new Map<number, Array<Deferred<BoardPresenceStats>>>();
  const connectionByBoard = new Map<number, Array<Deferred<BoardConnectionHolder | null>>>();

  const reportClimb = vi.fn(async () => true);
  const reportDisconnect = vi.fn(async () => true);
  const reportClear = vi.fn(async () => true);
  // Captured separately so assertions reference the bound mock directly
  // (referencing `client.fetchX` trips the unbound-method lint).
  const fetchRecentClimbs = vi.fn((boardId: number) => pushDeferred(recentByBoard, boardId).promise);
  const fetchStats = vi.fn((boardId: number) => pushDeferred(statsByBoard, boardId).promise);
  const fetchConnection = vi.fn((boardId: number) => pushDeferred(connectionByBoard, boardId).promise);

  // Transport reconnect registration. `triggerReconnect` fires the registered
  // callback the way graphql-ws `on('connected')` would on a reconnect.
  let reconnectCallback: (() => void) | null = null;
  const onReconnectUnsubscribe = vi.fn();
  const onReconnect = vi.fn((callback: () => void) => {
    reconnectCallback = callback;
    return onReconnectUnsubscribe;
  });
  const subscribeNowPlaying = vi.fn(
    (
      boardId: number,
      handler: (event: BoardPresenceEvent) => void,
      errorHandler?: (err: unknown) => void,
      completeHandler?: () => void,
    ): (() => void) => {
      subscribedBoardId = boardId;
      onEvent = handler;
      onError = errorHandler ?? null;
      onComplete = completeHandler ?? null;
      return unsubscribe;
    },
  );

  const client: BoardPresenceClient = {
    subscribeNowPlaying,
    fetchRecentClimbs,
    fetchStats,
    fetchConnection,
    reportClimb,
    reportDisconnect,
    reportClear,
    onReconnect,
    resolveBoardForSerial: vi.fn(),
  };

  return {
    client,
    unsubscribe,
    reportClimb,
    reportDisconnect,
    reportClear,
    fetchRecentClimbs,
    fetchStats,
    fetchConnection,
    subscribeNowPlaying,
    onReconnect,
    onReconnectUnsubscribe,
    triggerReconnect: () => reconnectCallback?.(),
    emit: (event: BoardPresenceEvent) => onEvent?.(event),
    emitError: (err: unknown) => onError?.(err),
    emitComplete: () => onComplete?.(),
    getSubscribedBoardId: () => subscribedBoardId,
    resolveRecent: (boardId: number, climbs: BoardPresenceClimb[]) => {
      const target = nextPendingDeferred(recentByBoard, boardId);
      target.resolve(climbs);
      return target.promise;
    },
    rejectRecent: (boardId: number, error: unknown) => {
      const target = nextPendingDeferred(recentByBoard, boardId);
      target.reject(error);
      return target.promise;
    },
    resolveStats: (boardId: number, stats: BoardPresenceStats) => {
      const target = nextPendingDeferred(statsByBoard, boardId);
      target.resolve(stats);
      return target.promise;
    },
    rejectStats: (boardId: number, error: unknown) => {
      const target = nextPendingDeferred(statsByBoard, boardId);
      target.reject(error);
      return target.promise;
    },
    resolveConnection: (boardId: number, nextHolder: BoardConnectionHolder | null) => {
      const target = nextPendingDeferred(connectionByBoard, boardId);
      target.resolve(nextHolder);
      return target.promise;
    },
    rejectConnection: (boardId: number, error: unknown) => {
      const target = nextPendingDeferred(connectionByBoard, boardId);
      target.reject(error);
      return target.promise;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(TEST_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useBoardPresence — null inputs', () => {
  it('stays inert with a null boardId', () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(null, harness.client));
    expect(result.current.currentClimb).toBeNull();
    expect(result.current.history).toEqual([]);
    expect(result.current.isLive).toBe(false);
    // A null boardId must not open a subscription or fire the catch-up fetches.
    expect(harness.getSubscribedBoardId()).toBeNull();
    expect(harness.fetchRecentClimbs).not.toHaveBeenCalled();
  });

  it('stays inert with a null client', () => {
    const { result } = renderHook(() => useBoardPresence(7, null));
    expect(result.current.currentClimb).toBeNull();
    expect(result.current.isLive).toBe(false);
  });

  it('report no-ops (resolves false) when inert', async () => {
    const { result } = renderHook(() => useBoardPresence(null, null));
    await expect(result.current.reportClimb({ uuid: 'q', climb: { uuid: 'c' } } as never, 40)).resolves.toBe(false);
  });
});

describe('useBoardPresence — Kilter current climb', () => {
  it('keeps the newest display across mixed backfill, native backfill, and live events without reporting it', async () => {
    const harness = makeClient();
    const native = climb('native', 1);
    const imported = climb('kilter', 100, {
      source: 'kilter',
      sentAt: new Date(TEST_NOW - 1_000_000 + 2000).toISOString(),
    });
    harness.client.fetchRecentHistory = vi.fn(async () => [imported, native]);
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    await waitFor(() => expect(result.current.currentClimb).toEqual(imported));
    await act(async () => {
      await harness.resolveRecent(1, [native]);
    });
    expect(result.current.currentClimb).toEqual(imported);

    const nextNative = climb('new-native', 2, { sentAt: new Date(TEST_NOW - 1_000_000 + 3000).toISOString() });
    act(() => harness.emit(setEvent(nextNative)));
    expect(result.current.currentClimb).toEqual(nextNative);
    act(() => harness.emit({ __typename: 'BoardHistoryUpdated', climbs: [imported], seq: 100 }));
    expect(result.current.currentClimb).toEqual(nextNative);

    const nextImport = climb('new-kilter', 101, {
      source: 'kilter',
      sentAt: new Date(TEST_NOW - 1_000_000 + 4000).toISOString(),
    });
    act(() => harness.emit({ __typename: 'BoardHistoryUpdated', climbs: [nextImport, imported], seq: 101 }));
    expect(result.current.currentClimb).toEqual(nextImport);
    expect(result.current.history).toEqual([nextImport, nextNative, imported, native]);
    expect(harness.reportClimb).not.toHaveBeenCalled();
    expect(harness.reportDisconnect).not.toHaveBeenCalled();
  });

  it('recovers the latest Kilter display on reconnect without stale native backfill overriding it', async () => {
    const harness = makeClient();
    const native = climb('native', 1);
    const imported = climb('kilter', 100, {
      source: 'kilter',
      sentAt: new Date(TEST_NOW - 1_000_000 + 2000).toISOString(),
    });
    const fetchRecentHistory = vi.fn().mockResolvedValueOnce([native]).mockResolvedValue([imported, native]);
    harness.client.fetchRecentHistory = fetchRecentHistory;
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    await act(async () => {
      await harness.resolveRecent(1, [native]);
      await harness.resolveStats(1, emptyStats);
      await harness.resolveConnection(1, null);
    });
    expect(result.current.currentClimb).toEqual(native);
    act(() => harness.triggerReconnect());
    await act(async () => {
      await harness.resolveRecent(1, [native]);
      await harness.resolveStats(1, emptyStats);
      await harness.resolveConnection(1, null);
    });
    await waitFor(() => expect(result.current.currentClimb).toEqual(imported));
    expect(fetchRecentHistory).toHaveBeenCalledTimes(2);
    expect(harness.reportClimb).not.toHaveBeenCalled();
  });
});

describe('useBoardPresence — subscribe before backfill', () => {
  it('subscribes before fetching recent climbs', () => {
    const harness = makeClient();
    renderHook(() => useBoardPresence(1, harness.client));
    // Subscription is attached synchronously in the effect, before the fetches.
    expect(harness.getSubscribedBoardId()).toBe(1);
    expect(harness.fetchRecentClimbs).toHaveBeenCalledWith(1);
    expect(harness.fetchStats).toHaveBeenCalledWith(1);
    expect(harness.subscribeNowPlaying.mock.invocationCallOrder[0]).toBeLessThan(
      harness.fetchRecentClimbs.mock.invocationCallOrder[0],
    );
  });

  it('keeps a live event that lands before the backfill, and a stale backfill does not clobber it', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    // A newer live event (seq 5) arrives DURING catch-up, before the backfill.
    act(() => {
      harness.emit(setEvent(climb('live', 5)));
    });
    expect(result.current.currentClimb?.climbUuid).toBe('live');

    // The backfill resolves with OLDER history (seq 1-3). It must merge into
    // history without regressing the newer live current.
    await act(async () => {
      await harness.resolveRecent(1, [climb('old3', 3), climb('old2', 2), climb('old1', 1)]);
    });

    expect(result.current.currentClimb?.climbUuid).toBe('live');
    expect(result.current.currentClimb?.seq).toBe(5);
    // History contains both the live climb and the backfilled ones, newest-first.
    expect(result.current.history.map((entry) => entry.climbUuid)).toEqual(['live', 'old3', 'old2', 'old1']);
  });

  it('keeps a live clear that lands before backfill from being resurrected by older history', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    act(() => {
      harness.emit(clearEvent(10));
    });
    expect(result.current.currentClimb).toBeNull();

    await act(async () => {
      await harness.resolveRecent(1, [climb('cleared-before-backfill', 9)]);
    });

    expect(result.current.currentClimb).toBeNull();
    expect(result.current.history.map((entry) => entry.climbUuid)).toEqual(['cleared-before-backfill']);
  });

  it('adopts the newest backfilled climb as current when no live event has arrived', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('b', 4), climb('a', 2)]);
    });

    expect(result.current.currentClimb?.climbUuid).toBe('b');
    expect(result.current.history.map((entry) => entry.climbUuid)).toEqual(['b', 'a']);
  });

  it('stores stats once the fetch resolves and reports isLive', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    expect(result.current.isLive).toBe(true);

    await act(async () => {
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 12, hardestGrade: 'V8' });
    });
    expect(result.current.stats?.climbsSentCount).toBe(12);
    expect(result.current.stats?.hardestGrade).toBe('V8');
  });

  it('updates the stat tiles live from a BoardStatsUpdated push (no re-fetch)', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2, distinctClimbersCount: 1 });
    });
    expect(result.current.stats?.climbsSentCount).toBe(2);

    // A tick landed on the wall: the server pushes a fresh snapshot over the
    // subscription. The tiles update without any new fetch call.
    act(() => {
      harness.emit(statsEvent(7, { climbsSentCount: 3, distinctClimbersCount: 2, hardestGrade: 'V9' }));
    });
    expect(result.current.stats?.climbsSentCount).toBe(3);
    expect(result.current.stats?.distinctClimbersCount).toBe(2);
    expect(result.current.stats?.hardestGrade).toBe('V9');
    // The one fetch was the initial seed only — live pushes don't re-fetch.
    expect(harness.fetchStats).toHaveBeenCalledTimes(1);
  });

  it('a live push that arrives before the seed wins; the late seed cannot clobber it', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    // Live stats land first (subscription is attached before the fetch resolves).
    act(() => {
      harness.emit(statsEvent(4, { climbsSentCount: 5 }));
    });
    expect(result.current.stats?.climbsSentCount).toBe(5);

    // The slower cold fetch resolves with a now-stale snapshot — it must not win.
    await act(async () => {
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
    });
    expect(result.current.stats?.climbsSentCount).toBe(5);
  });

  it('flips isLive false when the subscription reports an error', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    expect(result.current.isLive).toBe(true);
    act(() => {
      harness.emitError(new Error('socket dropped'));
    });
    await waitFor(() => expect(result.current.isLive).toBe(false));
  });

  it('flips isLive false when the subscription completes', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    expect(result.current.isLive).toBe(true);
    act(() => {
      harness.emitComplete();
    });
    await waitFor(() => expect(result.current.isLive).toBe(false));
  });
});

describe('useBoardPresence — sequence gap recovery', () => {
  it('does not run gap catch-up before the initial recent-climbs fetch establishes a sequence baseline', () => {
    const harness = makeClient();
    renderHook(() => useBoardPresence(1, harness.client));

    act(() => {
      harness.emit(statsEvent(7, { climbsSentCount: 3 }));
    });

    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(1);
    expect(harness.fetchStats).toHaveBeenCalledTimes(1);
    expect(harness.fetchConnection).toHaveBeenCalledTimes(1);
  });

  it('repairs a missed live sequence with a hot-feed catch-up', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed-holder' }));
    });

    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(1);
    expect(result.current.history.map((entry) => entry.seq)).toEqual([1]);

    act(() => {
      harness.emit(setEvent(climb('live-newest', 4)));
    });

    expect(result.current.currentClimb?.climbUuid).toBe('live-newest');
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);
    expect(harness.fetchStats).toHaveBeenCalledTimes(2);
    expect(harness.fetchConnection).toHaveBeenCalledTimes(2);

    await act(async () => {
      await harness.resolveRecent(1, [climb('live-newest', 4), climb('missed', 3), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2, hardestGrade: 'V8' });
      await harness.resolveConnection(1, holder({ userId: 'catch-up-holder' }));
    });

    await waitFor(() => expect(result.current.history.map((entry) => entry.seq)).toEqual([4, 3, 1]));
    expect(result.current.currentClimb?.climbUuid).toBe('live-newest');
    expect(result.current.stats?.climbsSentCount).toBe(2);
    expect(result.current.stats?.hardestGrade).toBe('V8');
    expect(result.current.holder?.userId).toBe('catch-up-holder');
  });

  it('does not catch up for duplicate or out-of-order events', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('current', 5)]);
    });
    expect(result.current.history.map((entry) => entry.seq)).toEqual([5]);

    act(() => {
      harness.emit(setEvent(climb('older', 4)));
      harness.emit(setEvent(climb('current', 5)));
    });

    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(1);
    expect(harness.fetchStats).toHaveBeenCalledTimes(1);
    expect(harness.fetchConnection).toHaveBeenCalledTimes(1);
  });

  it('repairs history while keeping stale stats and holder when partial catch-up fetches fail', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed-holder' }));
    });

    act(() => {
      harness.emit(setEvent(climb('live-newest', 4)));
    });

    await act(async () => {
      await harness.resolveRecent(1, [climb('live-newest', 4), climb('missed', 3), climb('first', 1)]);
      await Promise.all([
        harness.rejectStats(1, new Error('stats fetch failed')).catch(() => undefined),
        harness.rejectConnection(1, new Error('connection fetch failed')).catch(() => undefined),
      ]);
    });

    await waitFor(() => expect(result.current.history.map((entry) => entry.seq)).toEqual([4, 3, 1]));
    expect(result.current.stats?.climbsSentCount).toBe(1);
    expect(result.current.holder?.userId).toBe('seed-holder');
  });

  it('coalesces multiple gaps while a catch-up is already in flight and reruns once', async () => {
    const harness = makeClient();
    renderHook(() => useBoardPresence(1, harness.client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed-holder' }));
    });

    act(() => {
      harness.emit(statsEvent(3, { climbsSentCount: 2 }));
    });
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);

    act(() => {
      harness.emit(connectionEvent(5, holder({ userId: 'second-gap' })));
    });
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
      await harness.resolveConnection(1, holder({ userId: 'first-catch-up' }));
    });

    await waitFor(() => expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(3));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
      await harness.resolveConnection(1, holder({ userId: 'second-catch-up' }));
    });

    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(3);
  });
});

describe('useBoardPresence — reconnect / foreground / manual catch-up', () => {
  // Seed a board with one climb (seq 1) so observedSeq is a non-zero baseline.
  async function mountSeeded(onCatchUp?: (info: { reason: string; recoveredThroughSeqDelta: number }) => void) {
    const harness = makeClient();
    const view = renderHook(() => useBoardPresence(1, harness.client, onCatchUp));
    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
    });
    return { harness, view };
  }

  it('does not fire catch-up telemetry on the initial mount/backfill', async () => {
    const onCatchUp = vi.fn();
    // Seeding goes through the direct backfill path, NOT runCatchUp — so no
    // telemetry should fire on mount. Guards a future refactor that routes the
    // initial backfill through runCatchUp from silently emitting spurious events.
    await mountSeeded(onCatchUp);
    expect(onCatchUp).not.toHaveBeenCalled();
  });

  it('registers a reconnect listener and catches up when the transport reconnects', async () => {
    const onCatchUp = vi.fn();
    const { harness } = await mountSeeded(onCatchUp);
    expect(harness.onReconnect).toHaveBeenCalledTimes(1);
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(1);
    expect(onCatchUp).not.toHaveBeenCalled();

    // A reconnect must re-read the durable history WITHOUT waiting for a later
    // live event to reveal the gap (the whole point of the fix).
    act(() => harness.triggerReconnect());
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);
    expect(harness.fetchStats).toHaveBeenCalledTimes(2);
    expect(harness.fetchConnection).toHaveBeenCalledTimes(2);

    await act(async () => {
      await harness.resolveRecent(1, [climb('missed-while-offline', 3), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
    });

    // seq advanced 1 → 3 ⇒ ~2 events were silently dropped and just recovered.
    expect(onCatchUp).toHaveBeenCalledWith({ reason: 'reconnect', recoveredThroughSeqDelta: 2 });
  });

  it('refresh() runs a manual catch-up and reports the manual reason', async () => {
    const onCatchUp = vi.fn();
    const { harness, view } = await mountSeeded(onCatchUp);

    act(() => view.result.current.refresh());
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);

    await act(async () => {
      await harness.resolveRecent(1, [climb('newer', 4), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
    });

    expect(onCatchUp).toHaveBeenCalledWith({ reason: 'manual', recoveredThroughSeqDelta: 3 });
  });

  it('keeps a newer live release while an older holder snapshot waits for history', async () => {
    const { harness, view } = await mountSeeded();
    act(() => view.result.current.refresh());
    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
    });

    act(() => harness.emit(connectionEvent(2, null)));
    expect(view.result.current.holder).toBeNull();

    await act(async () => {
      await harness.resolveRecent(1, [climb('newer', 3), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
    });

    expect(view.result.current.currentClimb?.seq).toBe(3);
    expect(view.result.current.holder).toBeNull();
    expect(view.result.current.lastConnectionSeq).toBe(3);
    expect(view.result.current.lastHolderChangeSeq).toBe(2);
  });

  it('accepts a delayed holder release after catch-up history advances past its sequence', async () => {
    const { harness, view } = await mountSeeded();
    act(() => view.result.current.refresh());
    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
      await harness.resolveRecent(1, [climb('newer', 3), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
    });
    expect(view.result.current.holder?.userId).toBe('seed');
    expect(view.result.current.currentClimb?.seq).toBe(3);

    // The history response raced ahead of this live holder event. Its climb
    // sequence must not make an older holder snapshot authoritative through 3.
    act(() => harness.emit(connectionEvent(2, null)));

    expect(view.result.current.holder).toBeNull();
    expect(view.result.current.lastConnectionSeq).toBe(3);
  });

  it('still repairs a missed holder when no live holder event intervenes', async () => {
    const { harness, view } = await mountSeeded();
    act(() => view.result.current.refresh());
    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'new-holder' }));
      await harness.resolveRecent(1, [climb('newer', 3), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
    });

    expect(view.result.current.holder?.userId).toBe('new-holder');
    expect(view.result.current.currentClimb?.seq).toBe(3);
    expect(view.result.current.lastConnectionSeq).toBe(3);
    expect(view.result.current.lastHolderChangeSeq).toBe(3);
  });

  it('keeps a delayed pre-take holder event below the repaired takeover cursor', async () => {
    const { harness, view } = await mountSeeded();
    act(() => view.result.current.refresh());
    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
      await harness.resolveRecent(1, [climb('newer', 13), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
    });
    const connectionSeqAtTake = view.result.current.lastConnectionSeq;
    expect(connectionSeqAtTake).toBe(13);

    act(() => harness.emit(connectionEvent(2, holder({ userId: 'earlier-peer' }))));
    expect(view.result.current.holder?.userId).toBe('earlier-peer');
    expect(view.result.current.lastConnectionSeq).toBe(connectionSeqAtTake);
    expect(view.result.current.lastHolderChangeSeq > connectionSeqAtTake).toBe(false);

    act(() => harness.emit(connectionEvent(14, holder({ userId: 'later-peer' }))));
    expect(view.result.current.holder?.userId).toBe('later-peer');
    expect(view.result.current.lastConnectionSeq).toBe(14);
    expect(view.result.current.lastHolderChangeSeq > connectionSeqAtTake).toBe(true);
  });

  it('does not let another stream advance an older layer catch-up over a live roster', async () => {
    const harness = makeClient();
    const initialLayers: BoardLayersSnapshot = {
      boardId: 1,
      layers: [],
      observedAt: '2026-08-30T00:00:00.000Z',
      stale: false,
      seq: 10,
    };
    const delayedLayers = deferred<BoardLayersSnapshot | null>();
    const fetchLayers = vi.fn().mockResolvedValueOnce(initialLayers).mockReturnValueOnce(delayedLayers.promise);
    const client: BoardPresenceClient = { ...harness.client, fetchLayers };
    const { result } = renderHook(() => useBoardPresence(1, client));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats });
      await harness.resolveConnection(1, null);
    });
    await waitFor(() => expect(result.current.layers?.seq).toBe(10));

    act(() => result.current.refresh());
    expect(fetchLayers).toHaveBeenCalledTimes(2);
    const liveLayers: BoardLayersSnapshot = {
      ...initialLayers,
      layers: [
        {
          color: '#00FF00',
          remainingSeconds: 120,
          climbUuid: 'live-layer',
          angle: 40,
          geometryKnown: true,
          placementIds: [1_000_001],
        },
      ],
      observedAt: '2026-08-30T00:00:10.000Z',
      seq: 12,
    };
    act(() => {
      harness.emit({ __typename: 'BoardLayersChanged', snapshot: liveLayers });
    });

    await act(async () => {
      delayedLayers.resolve(initialLayers);
      await delayedLayers.promise;
      await harness.resolveRecent(1, [climb('newer-other-stream', 15), climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats });
      await harness.resolveConnection(1, null);
    });

    await waitFor(() => expect(result.current.layers).toEqual(liveLayers));
  });

  it('refresh("foreground") reports the foreground reason', async () => {
    const onCatchUp = vi.fn();
    const { harness, view } = await mountSeeded(onCatchUp);

    act(() => view.result.current.refresh('foreground'));
    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'seed' }));
    });

    // Nothing newer arrived ⇒ delta 0, but the trigger is still reported.
    expect(onCatchUp).toHaveBeenCalledWith({ reason: 'foreground', recoveredThroughSeqDelta: 0 });
  });

  it('reports a zero delta for a cold-start catch-up (no false "dropped events" signal)', async () => {
    const onCatchUp = vi.fn();
    const harness = makeClient();
    renderHook(() => useBoardPresence(1, harness.client, onCatchUp));

    // Reconnect fires before any baseline exists (observedSeq still 0). Even if
    // the catch-up pulls climbs, the delta must be 0 — that's the cold-start
    // seed, not a recovery of dropped events.
    act(() => harness.triggerReconnect());
    await act(async () => {
      // The mount backfill + the reconnect catch-up each issued a fetch; resolve
      // both rounds so the catch-up's allSettled chain completes.
      await harness.resolveRecent(1, [climb('a', 5)]);
      await harness.resolveStats(1, { ...emptyStats });
      await harness.resolveConnection(1, null);
      await harness.resolveRecent(1, [climb('a', 5)]);
      await harness.resolveStats(1, { ...emptyStats });
      await harness.resolveConnection(1, null);
    });

    expect(onCatchUp).toHaveBeenCalledWith({ reason: 'reconnect', recoveredThroughSeqDelta: 0 });
  });

  // Board plan item 8: the drive's watcher asks "did someone take the board
  // after sequence N", and a catch-up moves `lastConnectionSeq` through every
  // stats event it repaired even when the holder is the same.
  it('moves lastHolderChangeSeq on a holder push and a changed read, never on a catch-up that reads the same holder', async () => {
    const { harness, view } = await mountSeeded();
    const current = () => view.result.current;
    expect(current().lastHolderChangeSeq).toBe(0);

    act(() => harness.emit(connectionEvent(2, holder({ userId: 'sam', displayName: 'Sam' }))));
    expect(current().lastConnectionSeq).toBe(2);
    expect(current().lastHolderChangeSeq).toBe(2);

    // A tick on the board: its stats event is one past the newest climb.
    act(() => harness.emit(statsEvent(3, { climbsSentCount: 2 })));
    act(() => current().refresh('foreground'));
    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
      await harness.resolveConnection(1, holder({ userId: 'sam', displayName: 'Sam' }));
    });
    expect(current().lastConnectionSeq).toBe(3);
    expect(current().lastHolderChangeSeq).toBe(2);

    // A missed hand-off that only a catch-up reveals still counts.
    act(() => harness.emit(statsEvent(4, { climbsSentCount: 3 })));
    act(() => current().refresh('foreground'));
    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 3 });
      await harness.resolveConnection(1, holder({ userId: 'alex', displayName: 'Alex' }));
    });
    expect(current().holder?.userId).toBe('alex');
    expect(current().lastHolderChangeSeq).toBe(4);
  });

  it('unsubscribes the reconnect listener on unmount', () => {
    const harness = makeClient();
    const { unmount } = renderHook(() => useBoardPresence(1, harness.client));
    expect(harness.onReconnect).toHaveBeenCalledTimes(1);
    expect(harness.onReconnectUnsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(harness.onReconnectUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('still functions when the client does not implement onReconnect (web/read-only)', async () => {
    const harness = makeClient();
    const clientWithoutReconnect: BoardPresenceClient = { ...harness.client, onReconnect: undefined };
    const { result } = renderHook(() => useBoardPresence(1, clientWithoutReconnect));

    await act(async () => {
      await harness.resolveRecent(1, [climb('first', 1)]);
      await harness.resolveStats(1, { ...emptyStats });
      await harness.resolveConnection(1, null);
    });

    // refresh() still drives a catch-up even with no reconnect hook available.
    act(() => result.current.refresh());
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);
  });
});

describe('useBoardPresence — switching boards', () => {
  it('resets state, resubscribes, and ignores the old board’s late async', async () => {
    const harness = makeClient();
    const { result, rerender } = renderHook(({ boardId }) => useBoardPresence(boardId, harness.client), {
      initialProps: { boardId: 1 },
    });

    act(() => {
      harness.emit(setEvent(climb('board1', 9)));
    });
    expect(result.current.currentClimb?.climbUuid).toBe('board1');

    // Switch to board 2 BEFORE board 1's fetch resolves.
    rerender({ boardId: 2 });

    // State reset for the new board; resubscribed to board 2.
    expect(result.current.currentClimb).toBeNull();
    expect(result.current.history).toEqual([]);
    expect(harness.getSubscribedBoardId()).toBe(2);
    expect(harness.unsubscribe).toHaveBeenCalledTimes(1);

    // Board 1's late backfill resolves AFTER the switch — it must be ignored
    // (the stale-board guard rejects a result for a superseded boardId).
    await act(async () => {
      await harness.resolveRecent(1, [climb('board1-late', 3)]);
    });
    expect(result.current.history).toEqual([]);
    expect(result.current.currentClimb).toBeNull();

    // Board 2's own live event applies normally.
    act(() => {
      harness.emit(setEvent(climb('board2', 2)));
    });
    expect(result.current.currentClimb?.climbUuid).toBe('board2');
  });

  it('resets stats on board switch and ignores the old board’s late stats fetch', async () => {
    const harness = makeClient();
    const { result, rerender } = renderHook(({ boardId }) => useBoardPresence(boardId, harness.client), {
      initialProps: { boardId: 1 },
    });

    await act(async () => {
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 7, hardestGrade: 'V7' });
    });
    expect(result.current.stats?.climbsSentCount).toBe(7);

    // Switch to board 2: the prior wall's tiles must not bleed into the next.
    rerender({ boardId: 2 });
    expect(result.current.stats).toBeNull();

    // A late stats fetch for board 1 resolving after the switch is ignored.
    await act(async () => {
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 99 });
    });
    expect(result.current.stats).toBeNull();

    // Board 2's own stats seed populates normally.
    await act(async () => {
      await harness.resolveStats(2, { ...emptyStats, climbsSentCount: 1 });
    });
    expect(result.current.stats?.climbsSentCount).toBe(1);
  });

  it('ignores a late gap catch-up from the previous board after switching boards', async () => {
    const harness = makeClient();
    const { result, rerender } = renderHook(({ boardId }) => useBoardPresence(boardId, harness.client), {
      initialProps: { boardId: 1 },
    });

    await act(async () => {
      await harness.resolveRecent(1, [climb('board1-current', 1)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 1 });
      await harness.resolveConnection(1, holder({ userId: 'board1-holder' }));
    });

    act(() => {
      harness.emit(setEvent(climb('board1-gap', 4)));
    });
    expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);

    rerender({ boardId: 2 });
    expect(result.current.currentClimb).toBeNull();
    expect(result.current.history).toEqual([]);

    await act(async () => {
      await harness.resolveRecent(1, [climb('board1-gap', 4), climb('board1-missed', 3)]);
      await harness.resolveStats(1, { ...emptyStats, climbsSentCount: 2 });
      await harness.resolveConnection(1, holder({ userId: 'late-board1-holder' }));
    });

    expect(result.current.currentClimb).toBeNull();
    expect(result.current.history).toEqual([]);
    expect(result.current.stats).toBeNull();
    expect(result.current.holder).toBeNull();
  });

  it('unsubscribes on unmount', () => {
    const harness = makeClient();
    const { unmount } = renderHook(() => useBoardPresence(1, harness.client));
    expect(harness.unsubscribe).not.toHaveBeenCalled();
    unmount();
    expect(harness.unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('useBoardPresence — actions', () => {
  it('reportClimb forwards the active boardId, climb, and angle', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(3, harness.client));
    const input = { uuid: 'q1', climb: { uuid: 'c1' } } as never;

    await act(async () => {
      await result.current.reportClimb(input, 25);
    });

    expect(harness.reportClimb).toHaveBeenCalledWith(3, input, 25);
  });

  it('reportClimbWithUndoTarget captures the current climb before the report resolves', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(3, harness.client));
    act(() => {
      harness.emit(setEvent(climb('restore-me', 1, { angle: 30, queueItemUuid: 'qi-restore' })));
    });

    let reportResult = { accepted: false, undoTarget: null as BoardPresenceClimb | null };
    await act(async () => {
      reportResult = await result.current.reportClimbWithUndoTarget(
        { uuid: 'q2', climb: { uuid: 'takeover' } } as never,
        40,
      );
    });

    expect(reportResult.accepted).toBe(true);
    expect(reportResult.undoTarget?.climbUuid).toBe('restore-me');
    expect(result.current.undoTarget?.climbUuid).toBe('restore-me');
    expect(result.current.getUndoTarget()?.climbUuid).toBe('restore-me');
  });

  it('reportDisconnect forwards the active boardId to the client', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(3, harness.client));

    let accepted = false;
    await act(async () => {
      accepted = await result.current.reportDisconnect();
    });

    expect(accepted).toBe(true);
    expect(harness.reportDisconnect).toHaveBeenCalledWith(3);
  });

  it('reportDisconnect resolves false when inert', async () => {
    const { result } = renderHook(() => useBoardPresence(null, null));
    await expect(result.current.reportDisconnect()).resolves.toBe(false);
  });

  it('reportClear forwards the active boardId to the client', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(3, harness.client));

    let accepted = false;
    await act(async () => {
      accepted = await result.current.reportClear();
    });

    expect(accepted).toBe(true);
    expect(harness.reportClear).toHaveBeenCalledWith(3);
  });

  it('reportClear resolves false when inert or when the client cannot clear', async () => {
    const { result: inert } = renderHook(() => useBoardPresence(null, null));
    await expect(inert.current.reportClear()).resolves.toBe(false);

    const harness = makeClient();
    delete harness.client.reportClear;
    const { result } = renderHook(() => useBoardPresence(3, harness.client));
    await expect(result.current.reportClear()).resolves.toBe(false);
  });
});

describe('useBoardPresence — Turn off all lights (#7015)', () => {
  const clearOf = (seq: number, climbUuid: string | null): BoardPresenceEvent => ({
    __typename: 'BoardClimbCleared',
    clearedAt: new Date(TEST_NOW - 1_000_000 + seq * 1000).toISOString(),
    seq,
    climbUuid,
  });

  it('stops naming the climb on the wall when the holder turns the lights off, and keeps the send in history', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    const angelEyes = climb('angel-eyes', 5);
    act(() => harness.emit(setEvent(angelEyes)));
    expect(result.current.currentClimb).toEqual(angelEyes);

    act(() => harness.emit(clearOf(6, 'angel-eyes')));

    expect(result.current.currentClimb).toBeNull();
    expect(result.current.clearedClimbUuid).toBe('angel-eyes');
    expect(result.current.history).toEqual([angelEyes]);
  });

  it('keeps a late joiner dark when the replayed clear beats the history backfill', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    act(() => harness.emit(clearOf(6, 'angel-eyes')));
    await act(async () => {
      await harness.resolveRecent(1, [climb('angel-eyes', 5), climb('older', 4)]);
    });

    expect(result.current.currentClimb).toBeNull();
    expect(result.current.clearedClimbUuid).toBe('angel-eyes');
    expect(result.current.history).toHaveLength(2);
  });

  it('lets a relit climb take the wall back', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    act(() => harness.emit(setEvent(climb('angel-eyes', 5))));
    act(() => harness.emit(clearOf(6, 'angel-eyes')));
    act(() => harness.emit(setEvent(climb('angel-eyes', 7))));

    expect(result.current.currentClimb?.climbUuid).toBe('angel-eyes');
    expect(result.current.clearedClimbUuid).toBeNull();
  });

  it('exposes the cleared climb through a narrow provider context', async () => {
    const harness = makeClient();
    const snapshots: Array<string | null> = [];
    function ClearedConsumer() {
      snapshots.push(useBoardPresenceClearedClimbUuid());
      return null;
    }
    render(
      <BoardPresenceProvider boardId={1} client={harness.client}>
        <ClearedConsumer />
      </BoardPresenceProvider>,
    );
    act(() => harness.emit(setEvent(climb('angel-eyes', 5))));
    act(() => harness.emit(clearOf(6, 'angel-eyes')));
    await waitFor(() => expect(snapshots.at(-1)).toBe('angel-eyes'));
    const rendersAfterClear = snapshots.length;

    // Holder churn leaves the cleared climb as it is: no re-render.
    act(() => harness.emit(connectionEvent(7, holder())));
    expect(snapshots).toHaveLength(rendersAfterClear);
  });
});

describe('useBoardPresence — connection holder', () => {
  it('seeds the holder from fetchConnection for a late joiner', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));
    expect(harness.fetchConnection).toHaveBeenCalledWith(1);
    expect(result.current.holder).toBeNull();

    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'alice', displayName: 'Alice' }));
    });
    expect(result.current.holder?.userId).toBe('alice');
    expect(result.current.holder?.displayName).toBe('Alice');
    expect(result.current.lastConnectionSeq).toBe(0);
  });

  it('updates the holder live from a BoardConnectionChanged push', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    act(() => {
      harness.emit(connectionEvent(2, holder({ userId: 'bob', displayName: 'Bob' })));
    });
    expect(result.current.holder?.userId).toBe('bob');
    expect(result.current.lastConnectionSeq).toBe(2);

    // A later push frees the board.
    act(() => {
      harness.emit(connectionEvent(3, null));
    });
    expect(result.current.holder).toBeNull();
    expect(result.current.lastConnectionSeq).toBe(3);
  });

  it('a live push that arrives before the seed wins; the late seed cannot clobber it', async () => {
    const harness = makeClient();
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    act(() => {
      harness.emit(connectionEvent(4, holder({ userId: 'live' })));
    });
    expect(result.current.holder?.userId).toBe('live');

    await act(async () => {
      await harness.resolveConnection(1, holder({ userId: 'stale-seed' }));
    });
    expect(result.current.holder?.userId).toBe('live');
  });

  it('resets the holder on board switch', async () => {
    const harness = makeClient();
    const { result, rerender } = renderHook(({ boardId }) => useBoardPresence(boardId, harness.client), {
      initialProps: { boardId: 1 },
    });

    act(() => {
      harness.emit(connectionEvent(2, holder({ userId: 'board1-holder' })));
    });
    expect(result.current.holder?.userId).toBe('board1-holder');

    rerender({ boardId: 2 });
    expect(result.current.holder).toBeNull();
    expect(result.current.lastConnectionSeq).toBe(0);
  });
});

describe('BoardPresenceProvider — split contexts', () => {
  it('expires retained history on foreground without changing the live hero, holder or sequence', async () => {
    const harness = makeClient();
    const pagedClimb = climb('paged', 0);
    harness.client.fetchHistoryPage = vi.fn(async () => ({ entries: [pagedClimb], nextCursor: null }));
    let feed: ReturnType<typeof useBoardPresenceFeed> | undefined;
    let current: ReturnType<typeof useBoardPresenceCurrent> | undefined;
    let actions: ReturnType<typeof useBoardPresenceActions> | undefined;
    let pagination: ReturnType<typeof useBoardHistoryPagination> | undefined;
    function Reader() {
      feed = useBoardPresenceFeed();
      current = useBoardPresenceCurrent();
      actions = useBoardPresenceActions();
      pagination = useBoardHistoryPagination();
      return null;
    }
    await act(async () => {
      render(
        <BoardPresenceProvider boardId={1} client={harness.client}>
          <Reader />
        </BoardPresenceProvider>,
      );
    });
    const liveClimb = climb('still-lit', 1);
    act(() => {
      harness.emit(setEvent(liveClimb));
      harness.emit(connectionEvent(2, holder()));
    });
    expect(feed?.history).toEqual([liveClimb]);
    expect(pagination?.olderHistory).toEqual([pagedClimb]);
    const beforeExpiry = current;
    vi.mocked(Date.now).mockReturnValue(TEST_NOW + BOARD_HISTORY_WINDOW_MS + 1);
    act(() => actions?.refresh('foreground'));
    expect(feed?.history).toEqual([]);
    expect(pagination?.olderHistory).toEqual([]);
    expect(current).toBe(beforeExpiry);
    expect(current?.currentClimb).toEqual(liveClimb);
    expect(current?.holder).toEqual(holder());
    expect(current?.lastConnectionSeq).toBe(2);
  });

  it('keeps a cleared wall dark when its retained history expires', () => {
    const harness = makeClient();
    let feed: ReturnType<typeof useBoardPresenceFeed> | undefined;
    let current: ReturnType<typeof useBoardPresenceCurrent> | undefined;
    let actions: ReturnType<typeof useBoardPresenceActions> | undefined;
    function Reader() {
      feed = useBoardPresenceFeed();
      current = useBoardPresenceCurrent();
      actions = useBoardPresenceActions();
      return null;
    }
    render(
      <BoardPresenceProvider boardId={1} client={harness.client}>
        <Reader />
      </BoardPresenceProvider>,
    );
    act(() => {
      harness.emit(setEvent(climb('cleared', 1)));
      harness.emit(clearEvent(2));
    });
    const beforeExpiry = current;
    vi.mocked(Date.now).mockReturnValue(TEST_NOW + BOARD_HISTORY_WINDOW_MS + 1);
    act(() => actions?.refresh('foreground'));
    expect(feed?.history).toEqual([]);
    expect(current).toBe(beforeExpiry);
    expect(current?.currentClimb).toBeNull();
    expect(current?.clearedClimbUuid).toBe('cleared');
  });

  it('treats a fetched non-stale roster as untrusted until a live heartbeat arrives', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T00:00:29.000Z'));
    const harness = makeClient();
    const fetchedLayers: BoardLayersSnapshot = {
      boardId: 1,
      layers: [],
      observedAt: '2026-08-30T00:00:00.000Z',
      stale: false,
      seq: 20,
    };
    const client: BoardPresenceClient = {
      ...harness.client,
      fetchLayers: vi.fn(async () => fetchedLayers),
    };
    const { result } = renderHook(() => useBoardPresence(1, client));

    await act(async () => Promise.resolve());
    expect(result.current.layers).toEqual({ ...fetchedLayers, stale: true });

    act(() => {
      harness.emit({
        __typename: 'BoardLayersChanged',
        snapshot: { ...fetchedLayers, observedAt: '2026-08-30T00:00:29.000Z' },
      });
    });
    expect(result.current.layers?.stale).toBe(false);
  });

  it.each([
    ['behind', '2026-08-29T23:00:00.000Z'],
    ['ahead', '2026-08-30T01:00:00.000Z'],
  ])('marks a live layer snapshot stale from receipt time when the device clock is %s', (_clockSkew, observedAt) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-30T00:00:00.000Z'));
    const harness = makeClient();
    const snapshot: BoardLayersSnapshot = {
      boardId: 1,
      layers: [
        {
          color: '#00FF00',
          remainingSeconds: 120,
          climbUuid: 'quantum-climb',
          angle: 40,
          geometryKnown: true,
          placementIds: [1_000_001],
        },
      ],
      observedAt,
      stale: false,
      seq: 20,
    };
    const { result } = renderHook(() => useBoardPresence(1, harness.client));

    act(() => {
      harness.emit({ __typename: 'BoardLayersChanged', snapshot });
    });
    expect(result.current.layers?.stale).toBe(false);

    act(() => {
      vi.advanceTimersByTime(29_999);
    });
    expect(result.current.layers?.stale).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.layers?.stale).toBe(true);
  });

  it('keeps action-only consumers stable when current/feed state changes', async () => {
    const harness = makeClient();
    const renderCounts = { actions: 0, current: 0, feed: 0 };
    const currentSnapshots: Array<ReturnType<typeof useBoardPresenceCurrent>> = [];
    const feedSnapshots: Array<ReturnType<typeof useBoardPresenceFeed>> = [];

    function ActionConsumer() {
      renderCounts.actions += 1;
      useBoardPresenceActions();
      return null;
    }

    function CurrentConsumer() {
      renderCounts.current += 1;
      currentSnapshots.push(useBoardPresenceCurrent());
      return null;
    }

    function FeedConsumer() {
      renderCounts.feed += 1;
      feedSnapshots.push(useBoardPresenceFeed());
      return null;
    }

    function Consumers() {
      return (
        <>
          <ActionConsumer />
          <CurrentConsumer />
          <FeedConsumer />
        </>
      );
    }

    render(
      <BoardPresenceProvider boardId={1} client={harness.client}>
        <Consumers />
      </BoardPresenceProvider>,
    );

    await waitFor(() => expect(currentSnapshots.at(-1)?.isLive).toBe(true));
    const actionRenderCountAfterAttach = renderCounts.actions;

    act(() => {
      harness.emit(setEvent(climb('live-context', 4)));
    });

    await waitFor(() => expect(currentSnapshots.at(-1)?.currentClimb?.climbUuid).toBe('live-context'));
    expect(feedSnapshots.at(-1)?.history.map((entry) => entry.climbUuid)).toEqual(['live-context']);
    expect(renderCounts.actions).toBe(actionRenderCountAfterAttach);
    expect(renderCounts.current).toBeGreaterThan(1);
    expect(renderCounts.feed).toBeGreaterThan(1);

    act(() => {
      harness.emit(connectionEvent(5, holder({ userId: 'new-holder' })));
    });
    expect(currentSnapshots.at(-1)?.lastConnectionSeq).toBe(5);
    expect(renderCounts.actions).toBe(actionRenderCountAfterAttach);
  });

  it('exposes a presence-only hasClimb that flips on appear/disappear, not on climb identity', async () => {
    const harness = makeClient();
    let hasClimbRenderCount = 0;
    const hasClimbSnapshots: boolean[] = [];

    function HasClimbConsumer() {
      hasClimbRenderCount += 1;
      hasClimbSnapshots.push(useBoardPresenceHasClimb());
      return null;
    }

    render(
      <BoardPresenceProvider boardId={1} client={harness.client}>
        <HasClimbConsumer />
      </BoardPresenceProvider>,
    );

    // Live feed, no climb yet → false.
    await waitFor(() => expect(hasClimbSnapshots.at(-1)).toBe(false));

    // A climb appears → flips true (one re-render of the hasClimb consumer).
    act(() => {
      harness.emit(setEvent(climb('first', 1)));
    });
    await waitFor(() => expect(hasClimbSnapshots.at(-1)).toBe(true));
    const rendersAfterAppear = hasClimbRenderCount;

    // The climb CHANGES identity (board-level climb change). hasClimb stays true,
    // so the presence-only consumer must NOT re-render — this is what keeps the
    // accessory host mounted across a change (no doubled snapshot).
    act(() => {
      harness.emit(setEvent(climb('second', 2)));
    });
    expect(hasClimbSnapshots.at(-1)).toBe(true);
    expect(hasClimbRenderCount).toBe(rendersAfterAppear);

    // Clearing the wall flips it back to false.
    act(() => {
      harness.emit(clearEvent(3));
    });
    await waitFor(() => expect(hasClimbSnapshots.at(-1)).toBe(false));
  });

  it('narrows wall-climb consumers to climb changes only — no re-render on stats/connection churn', async () => {
    const harness = makeClient();
    let wallClimbRenderCount = 0;
    const wallClimbSnapshots: Array<BoardPresenceClimb | null> = [];

    function WallClimbConsumer() {
      wallClimbRenderCount += 1;
      wallClimbSnapshots.push(useBoardPresenceWallClimb());
      return null;
    }

    render(
      <BoardPresenceProvider boardId={1} client={harness.client}>
        <WallClimbConsumer />
      </BoardPresenceProvider>,
    );

    // Live feed, no climb yet → null.
    await waitFor(() => expect(wallClimbRenderCount).toBeGreaterThan(0));
    expect(wallClimbSnapshots.at(-1)).toBeNull();

    // A climb lights up → the consumer re-renders with the new wall climb.
    act(() => {
      harness.emit(setEvent(climb('wall-1', 1)));
    });
    await waitFor(() => expect(wallClimbSnapshots.at(-1)?.climbUuid).toBe('wall-1'));
    const rendersAfterClimb = wallClimbRenderCount;

    // Stats and connection pushes must NOT re-render this narrow consumer — it
    // only reads the wall's lit climb, not the whole current/feed state.
    act(() => {
      harness.emit(statsEvent(2, { climbsSentCount: 5 }));
      harness.emit(connectionEvent(3, holder({ userId: 'holder-1' })));
    });
    expect(wallClimbRenderCount).toBe(rendersAfterClimb);
    expect(wallClimbSnapshots.at(-1)?.climbUuid).toBe('wall-1');

    // A genuine new climb set DOES re-render it.
    act(() => {
      harness.emit(setEvent(climb('wall-2', 4)));
    });
    await waitFor(() => expect(wallClimbSnapshots.at(-1)?.climbUuid).toBe('wall-2'));
    expect(wallClimbRenderCount).toBeGreaterThan(rendersAfterClimb);
  });
});

it('withdraws same-channel state and rejects old seeds/events after the held UUID is removed', async () => {
  const harness = makeClient();
  const { result, rerender } = renderHook(
    ({ boardUuid }) => useBoardPresence(9, harness.client, undefined, boardUuid),
    { initialProps: { boardUuid: 'held-link' as string | null } },
  );
  expect(harness.fetchRecentClimbs).toHaveBeenLastCalledWith(9, 'held-link');
  expect(harness.fetchStats).toHaveBeenLastCalledWith(9, 'held-link');
  const retiredEvent = harness.subscribeNowPlaying.mock.calls[0][1];
  act(() => harness.emit(setEvent(climb('linked-current', 5))));
  expect(result.current.currentClimb?.climbUuid).toBe('linked-current');
  rerender({ boardUuid: null });
  expect(result.current.currentClimb).toBeNull();
  expect(result.current.history).toEqual([]);
  expect(result.current.holder).toBeNull();
  expect(harness.fetchRecentClimbs).toHaveBeenLastCalledWith(9);
  await act(async () => {
    retiredEvent(setEvent(climb('retired-event', 6)));
    await harness.resolveRecent(9, [climb('retired-seed', 7)]);
    await harness.resolveConnection(9, holder());
  });
  expect(result.current.currentClimb).toBeNull();
  expect(result.current.history).toEqual([]);
  expect(result.current.holder).toBeNull();
  await act(async () => {
    await harness.resolveRecent(9, [climb('current-public', 1)]);
  });
  expect(result.current.history.map((entry) => entry.climbUuid)).toEqual(['current-public']);
});

it.each(['complete', 'error'] as const)(
  'retires loaded and pending wall caches on terminal subscription %s',
  async (terminal) => {
    const harness = makeClient();
    const pendingPage = deferred<BoardPresenceClimb[]>();
    const fetchHistory = vi
      .fn()
      .mockResolvedValueOnce([climb('private-page', 1)])
      .mockReturnValueOnce(pendingPage.promise);
    const client: BoardPresenceClient = {
      ...harness.client,
      fetchHistory,
      fetchClimbRecentSenders: vi.fn(async () => [
        { userId: 'private-user', displayName: 'Private Name', avatarUrl: null, lastSentAt: '2026-10-12T00:00:00Z' },
      ]),
    };
    const snapshot: {
      page: ReturnType<typeof useBoardHistoryPagination> | null;
      senders: ReturnType<typeof useBoardClimbRecentSenders> | null;
      feed: ReturnType<typeof useBoardPresenceFeed> | null;
      current: ReturnType<typeof useBoardPresenceCurrent> | null;
      reader: ReturnType<typeof useBoardPresenceClient> | null;
    } = { page: null, senders: null, feed: null, current: null, reader: null };
    function PrivateWallSurface() {
      snapshot.page = useBoardHistoryPagination(1);
      snapshot.senders = useBoardClimbRecentSenders({ climbUuid: 'private-climb', angle: 40 });
      snapshot.feed = useBoardPresenceFeed();
      snapshot.current = useBoardPresenceCurrent();
      snapshot.reader = useBoardPresenceClient();
      return null;
    }
    render(
      <BoardPresenceProvider boardId={9} boardUuid="held-link" client={client}>
        <PrivateWallSurface />
      </BoardPresenceProvider>,
    );
    await act(async () => {
      harness.emit(setEvent(climb('private-current', 3)));
      await harness.resolveRecent(9, [climb('private-backfill', 2)]);
    });
    act(() => snapshot.page?.loadOlder());
    await act(async () => {
      await Promise.resolve();
    });
    expect(snapshot.page?.olderHistory).toHaveLength(1);
    expect(snapshot.senders?.senders[0]?.displayName).toBe('Private Name');
    act(() => snapshot.page?.loadOlder());
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    act(() => {
      if (terminal === 'complete') {
        harness.emitComplete();
      } else {
        harness.emitError(NOT_FOUND_ERROR);
      }
    });
    expect(snapshot.current?.currentClimb).toBeNull();
    expect(snapshot.feed?.history).toEqual([]);
    expect(snapshot.page?.olderHistory).toEqual([]);
    expect(snapshot.senders?.senders).toEqual([]);
    expect(snapshot.reader?.client).toBeNull();
    await act(async () => {
      pendingPage.resolve([climb('retired-page', 0)]);
      await pendingPage.promise;
      await harness.resolveConnection(9, holder());
      await harness.resolveStats(9, emptyStats);
      harness.emit(setEvent(climb('retired-event', 4)));
    });
    expect(snapshot.current?.currentClimb).toBeNull();
    expect(snapshot.current?.holder).toBeNull();
    expect(snapshot.feed?.stats).toBeNull();
    expect(snapshot.page?.olderHistory).toEqual([]);
  },
);

it.each([
  ['a transport failure (graphql-ws giving up reconnecting)', [new Error('Socket closed after 10 retries')]],
  ['a non-denial server error followed by completion', [RATE_LIMITED_ERROR, 'complete']],
] as const)('keeps the loaded wall, pages and refresh through %s', async (_case, steps) => {
  const harness = makeClient();
  const fetchHistory = vi.fn().mockResolvedValue([climb('older-page', 1)]);
  const client: BoardPresenceClient = { ...harness.client, fetchHistory };
  const snapshot: {
    page: ReturnType<typeof useBoardHistoryPagination> | null;
    feed: ReturnType<typeof useBoardPresenceFeed> | null;
    current: ReturnType<typeof useBoardPresenceCurrent> | null;
    reader: ReturnType<typeof useBoardPresenceClient> | null;
    actions: ReturnType<typeof useBoardPresenceActions> | null;
  } = { page: null, feed: null, current: null, reader: null, actions: null };
  function WallSurface() {
    snapshot.page = useBoardHistoryPagination(1);
    snapshot.feed = useBoardPresenceFeed();
    snapshot.current = useBoardPresenceCurrent();
    snapshot.reader = useBoardPresenceClient();
    snapshot.actions = useBoardPresenceActions();
    return null;
  }
  render(
    <BoardPresenceProvider boardId={9} boardUuid="held-link" client={client}>
      <WallSurface />
    </BoardPresenceProvider>,
  );
  await act(async () => {
    harness.emit(setEvent(climb('on-the-wall', 3)));
    await harness.resolveRecent(9, [climb('backfill', 2)]);
  });
  act(() => snapshot.page?.loadOlder());
  await act(async () => {
    await Promise.resolve();
  });
  expect(snapshot.page?.olderHistory).toHaveLength(1);

  act(() => {
    for (const step of steps) {
      if (step === 'complete') {
        harness.emitComplete();
      } else {
        harness.emitError(step);
      }
    }
  });
  expect(snapshot.current?.isLive).toBe(false);
  expect(snapshot.current?.currentClimb?.climbUuid).toBe('on-the-wall');
  expect(snapshot.feed?.history.map((entry) => entry.climbUuid)).toContain('backfill');
  expect(snapshot.page?.olderHistory).toHaveLength(1);
  expect(snapshot.reader?.client).toBe(client);
  const fetchesBeforeRefresh = harness.fetchRecentClimbs.mock.calls.length;
  act(() => snapshot.actions?.refresh());
  expect(harness.fetchRecentClimbs.mock.calls.length).toBe(fetchesBeforeRefresh + 1);
});

it.each([
  ['a GraphQLOperationError carrying NOT_FOUND', NOT_FOUND_ERROR, true],
  [
    'a raw GraphQLError[] carrying NOT_FOUND',
    [{ message: 'Board not found', extensions: { code: 'NOT_FOUND' } }],
    true,
  ],
  ['a rate-limited result', RATE_LIMITED_ERROR, false],
  ['a plain transport Error', new Error('Board not found'), false],
  ['a socket close event', { code: 1006, reason: '' }, false],
] as const)('isBoardReadDenied reads %s as %s', (_case, error, denied) => {
  expect(isBoardReadDenied(error)).toBe(denied);
});

it('keeps the live reader and loaded wall data through an ordinary transport reconnect', async () => {
  const harness = makeClient();
  const snapshot: {
    current: ReturnType<typeof useBoardPresenceCurrent> | null;
    reader: ReturnType<typeof useBoardPresenceClient> | null;
  } = { current: null, reader: null };
  function WallSurface() {
    snapshot.current = useBoardPresenceCurrent();
    snapshot.reader = useBoardPresenceClient();
    return null;
  }
  render(
    <BoardPresenceProvider boardId={9} boardUuid="held-link" client={harness.client}>
      <WallSurface />
    </BoardPresenceProvider>,
  );
  act(() => harness.emit(setEvent(climb('still-on-wall', 1))));
  const readerBeforeReconnect = snapshot.reader?.client;
  act(() => harness.triggerReconnect());
  expect(snapshot.current?.isLive).toBe(true);
  expect(snapshot.current?.currentClimb?.climbUuid).toBe('still-on-wall');
  expect(snapshot.reader?.client).toBe(readerBeforeReconnect);
  expect(harness.fetchRecentClimbs).toHaveBeenCalledTimes(2);
  await act(async () => {
    await harness.resolveRecent(9, [climb('still-on-wall', 1)]);
    await harness.resolveRecent(9, [climb('after-reconnect', 2)]);
  });
  expect(snapshot.current?.currentClimb?.climbUuid).toBe('still-on-wall');
  act(() => harness.emit(setEvent(climb('after-reconnect', 2))));
  expect(snapshot.current?.currentClimb?.climbUuid).toBe('after-reconnect');
  expect(snapshot.current?.isLive).toBe(true);
});

describe('terminal subscription recovery (#2713)', () => {
  afterEach(() => vi.useRealTimers());

  it('backs off, ignores retired callbacks, and preserves loaded history', () => {
    vi.useFakeTimers();
    const harness = makeClient();
    const { result, unmount } = renderHook(() => useBoardPresence(1, harness.client));
    act(() => harness.emit(setEvent(climb('loaded', 10))));
    const retiredHandler = harness.subscribeNowPlaying.mock.calls[0][1];
    const retiredComplete = harness.subscribeNowPlaying.mock.calls[0][3];
    act(() => harness.emitError(new Error('offline')));
    expect(result.current.isLive).toBe(false);
    expect(result.current.currentClimb?.climbUuid).toBe('loaded');
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    act(() => {
      retiredComplete?.();
      retiredHandler(setEvent(climb('stale', 100)));
    });
    expect(result.current.isDenied).toBe(false);
    expect(result.current.currentClimb?.climbUuid).toBe('loaded');
    act(() => harness.emitError(new Error('still offline')));
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(3);
    act(() => harness.emit(setEvent(climb('recovered', 11))));
    expect(result.current.currentClimb?.climbUuid).toBe('recovered');
    act(() => harness.emitError(new Error('new outage')));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(4);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['manual', 'foreground', 'reconnect'] as const)('retries immediately on %s', (reason) => {
    vi.useFakeTimers();
    const harness = makeClient();
    const { result, unmount } = renderHook(() => useBoardPresence(1, harness.client));
    act(() => harness.emitError(new Error('offline')));
    act(() => {
      if (reason === 'reconnect') {
        harness.triggerReconnect();
      } else {
        result.current.refresh(reason);
      }
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('handles synchronous failures and stops after access denial', () => {
    vi.useFakeTimers();
    const harness = makeClient();
    harness.subscribeNowPlaying.mockImplementationOnce(() => {
      throw new Error('offline');
    });
    const { result, unmount } = renderHook(() => useBoardPresence(1, harness.client));
    expect(result.current.isLive).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => harness.emitError(NOT_FOUND_ERROR));
    expect(result.current.isDenied).toBe(true);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('caps repeated failures at thirty seconds', () => {
    vi.useFakeTimers();
    const harness = makeClient();
    const { unmount } = renderHook(() => useBoardPresence(1, harness.client));
    for (const delay of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      const attempts = harness.subscribeNowPlaying.mock.calls.length;
      act(() => harness.emitError(new Error('offline')));
      act(() => {
        vi.advanceTimersByTime(delay - 1);
      });
      expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(attempts);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(attempts + 1);
    }
    unmount();
  });

  it('cancels retries when switching boards', () => {
    vi.useFakeTimers();
    const harness = makeClient();
    const { rerender, unmount } = renderHook(({ boardId }) => useBoardPresence(boardId, harness.client), {
      initialProps: { boardId: 1 },
    });
    act(() => harness.emitError(new Error('offline')));
    rerender({ boardId: 2 });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(harness.subscribeNowPlaying).toHaveBeenCalledTimes(2);
    expect(harness.getSubscribedBoardId()).toBe(2);
    unmount();
  });
});
