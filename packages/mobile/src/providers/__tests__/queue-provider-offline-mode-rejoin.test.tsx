// @vitest-environment jsdom
//
// Offline mode on → off must leave the crew session usable (found in QA of the
// crew rest clock, #6757). Turning offline mode on makes ConnectivityBridge
// dispose the graphql-ws client; the next `getWsClient()` builds a NEW one. The
// realtime engine kept its listeners and its queue/session subscriptions on the
// disposed client, so nothing re-joined the session on the new one, and every
// session mutation (FIRE, wall confirm, queue edits) went out on a fresh,
// never-joined connection: "Must be in a session to perform this operation
// (connectionId: <a different id each time>)".
//
// A second defect hid behind the first: graphql-ws's lazy mode closed the socket
// the moment JOIN_SESSION completed, before the streams or the mutation that
// follow it were sent, so they landed on a fresh, never-joined connection. On a
// normal launch the notification stream usually held the socket open; this
// harness has no such stream, which is what the first case below pins.
//
// Mocked transports cannot see this, so this suite runs the REAL stack from the
// queue provider down: `createWsClientModule`, `@boardsesh/graphql-client`,
// graphql-ws itself, the connectivity store and ConnectivityBridge. Only the
// socket is fake — a small graphql-transport-ws server that, like the backend,
// binds the session to the CONNECTION on JoinSession and rejects a
// membership-requiring mutation on a connection that never joined. Closes are
// asynchronous, as on a real socket.
vi.mock('../queue/use-board-continuation-feed', () => ({
  useBoardContinuationFeed: () => ({ climbs: [], isSettled: true }),
}));

import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { MUTATION_TIMEOUT_MS } from '@boardsesh/graphql-client';

const server = await vi.hoisted(async () =>
  (await import('./helpers/fake-graphql-ws-server')).createFakeGraphqlWsServer(),
);

// The REAL ws-client module, built from the shared core exactly as
// `ws-client.ts` builds it, with the fake socket and the real connectivity
// store's offline-mode switch.
vi.mock('../../lib/graphql/ws-client', async () => {
  const { createWsClientModule } = await import('../../lib/graphql/ws-client-core');
  const { getConnectivitySnapshot } = await import('../../lib/connectivity/connectivity-store');
  return createWsClientModule({
    createSocket: (url) => new server.FakeServerSocket(url) as unknown as WebSocket,
    captureAuthCredentialGeneration: () => 1,
    getAuthToken: async () => 'jwt-token',
    isAuthCredentialGenerationCurrent: () => true,
    ensureFreshToken: async () => true,
    recoverAuthRejection: async () => 'refreshed' as const,
    isOfflineModeOn: () => getConnectivitySnapshot().offlineMode,
    getClientIdentity: () => 'boardsesh-mobile/test',
  });
});

const rollout = vi.hoisted(() => ({ quantumEnabled: false }));

const http = vi.hoisted(() => ({
  request: vi.fn(),
}));

const analytics = vi.hoisted(() => ({
  track: vi.fn(),
  registerRenderSuperProperties: vi.fn(),
}));

const sessionStore = vi.hoisted(() => ({
  getStoredSessionId: vi.fn(async () => 'session-1' as string | null),
  setStoredSessionId: vi.fn(async () => {}),
  clearStoredSessionId: vi.fn(async () => {}),
  getStoredCreatedSessionId: vi.fn(async () => null as string | null),
  setStoredCreatedSessionId: vi.fn(async () => {}),
  clearStoredCreatedSessionId: vi.fn(async () => {}),
}));

const queueSnapshotStore = vi.hoisted(() => ({
  getStoredQueueSnapshot: vi.fn(async () => null),
  getQueueSnapshotGeneration: () => 0,
  setStoredQueueSnapshot: vi.fn(async () => {}),
  clearStoredQueueSnapshot: vi.fn(async () => {}),
}));

const activeBoard = vi.hoisted(() => ({
  stored: {
    uuid: 'board-1',
    slug: 'board-1',
    ownerId: 'owner-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,2',
    name: 'Test board',
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    isOwned: true,
    angle: 40,
    isAngleAdjustable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: false,
  } satisfies UserBoard,
  getStoredActiveBoard: vi.fn(),
  setActiveBoard: vi.fn(async () => true),
}));

const toast = vi.hoisted(() => ({
  showToast: vi.fn(),
}));

const errorReporter = vi.hoisted(() => ({
  reportError: vi.fn(),
  reportHandledError: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
}));

vi.mock('expo-crypto', () => ({
  randomUUID: () => 'test-correlation-id',
}));

vi.mock('@boardsesh/play-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/play-view')>()),
  emitWallConfirm: vi.fn(),
}));

vi.mock('../feature-flags-provider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../feature-flags-provider')>();
  return {
    ...actual,
    useFeatureFlag: (flag: Parameters<typeof actual.useFeatureFlag>[0]) => {
      const enabled = actual.useFeatureFlag(flag);
      return flag === 'quantum-board' ? rollout.quantumEnabled : enabled;
    },
    useBackendOutageDetectionEnabled: () => true,
    useInteractiveRequestDeadlineEnabled: () => true,
  };
});

vi.mock('../../lib/session-store', () => sessionStore);

vi.mock('../../lib/queue-snapshot-store', () => queueSnapshotStore);

vi.mock('../../lib/active-board-store', () => ({
  getStoredActiveBoard: activeBoard.getStoredActiveBoard,
}));

vi.mock('../../lib/graphql/use-active-board', () => ({
  getActiveBoardWriteGeneration: () => 0,
  useActiveBoard: () => ({ data: activeBoard.stored }),
  useSetActiveBoard: () => activeBoard.setActiveBoard,
}));

vi.mock('../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: http.request }),
}));

vi.mock('../../lib/analytics', () => analytics);

vi.mock('../toast-provider', () => ({
  useToast: () => ({ showToast: toast.showToast }),
}));

vi.mock('../queue-snackbar-provider', () => ({
  useQueueSnackbar: () => ({ showQueueAddedSnackbar: vi.fn() }),
}));

vi.mock('../queue/use-cross-board-add-gate', () => ({
  useCrossBoardAddGate: () => async () => ({ outcome: 'add' }),
}));

vi.mock('../party-profile-provider', () => ({
  usePartyProfile: () => ({ username: undefined, avatarUrl: undefined }),
}));

vi.mock('../../lib/error-reporting', () => ({
  reportError: errorReporter.reportError,
  reportHandledError: errorReporter.reportHandledError,
}));

vi.mock('../queue/use-reachable-board-keys', () => ({
  useReachableBoardKeys: () => new Set<string>(),
}));

import {
  __resetConnectivityStoreForTests,
  bindConnectivityStore,
  setDevForcedUnreachable,
  setOfflineMode,
} from '../../lib/connectivity/connectivity-store';
import { disposeWsClient } from '../../lib/graphql/ws-client';
import { WS_LAZY_CLOSE_TIMEOUT_MS } from '../../lib/graphql/ws-client-core';
import { __resetWsClientLifecycleForTests } from '../../lib/graphql/ws-client-lifecycle';
import { renderApp, renderAppWithRefresh, currentQueue } from './helpers/render-queue-with-connectivity';

/** Server-side records of membership-requiring mutations from `fromIndex` on. */
function sessionMutationsSince(fromIndex: number) {
  return server.operations.slice(fromIndex).filter(
    (operation) =>
      operation.operationName !== 'JoinSession' &&
      // Introspection is a read before JOIN, not a membership-requiring mutation.
      operation.operationName !== 'QueueCapabilitiesProbe' &&
      operation.outcome !== 'subscribed',
  );
}

async function waitForLiveSession() {
  await waitFor(() => {
    expect(server.liveSessionSocket()).not.toBeNull();
  });
  const socket = server.liveSessionSocket();
  if (!socket) {
    throw new Error('no live session socket');
  }
  return socket;
}

/** Let a few socket round trips (all setTimeout(0)) play out. */
async function settleNetwork() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe('QueueProvider — crew session after Offline mode on → off', () => {
  beforeEach(() => {
    server.reset();
    rollout.quantumEnabled = false;
    __resetConnectivityStoreForTests();
    bindConnectivityStore({
      probe: async () => 'healthy',
      readDeviceState: async () => ({ device: 'online', deviceReachability: 'reachable' }),
      onOnlineChange: () => {},
    });
    activeBoard.setActiveBoard.mockReset().mockResolvedValue(true);
    sessionStore.setStoredSessionId.mockClear();
    activeBoard.getStoredActiveBoard.mockReset();
    activeBoard.getStoredActiveBoard.mockResolvedValue(activeBoard.stored);
    toast.showToast.mockClear();
    errorReporter.reportHandledError.mockClear();
    sessionStore.getStoredSessionId.mockReset();
    sessionStore.getStoredSessionId.mockResolvedValue('session-1');
    http.request.mockReset();
    // Cold-start restore verifies the stored session over HTTP before joining.
    http.request.mockImplementation(async (operation: string) => {
      if (operation.includes('SessionStatus')) {
        return { sessionStatus: 'active', sessionRestoreBoardPath: 'kilter/1/10/1/40' };
      }
      if (operation.includes('GetSessionQueueState')) {
        return { session: { queueState: null } };
      }
      return {};
    });
  });

  afterEach(() => {
    cleanup();
    // The ws-client module is one per file, like the app's: drop this test's
    // client so the next test cannot inherit a socket the fake server reset.
    disposeWsClient();
    // A test that failed before its own teardown must not leave listeners on
    // the module-level buses for the next one.
    __resetWsClientLifecycleForTests();
    __resetConnectivityStoreForTests();
    vi.useRealTimers();
  });

  // Nothing but the session holds the socket here, so the join's own
  // completion must not close it under the streams and mutations that follow.
  it('joins and confirms a climb on the wall over one connection on a normal launch', async () => {
    const queueRef = renderApp();
    const socket = await waitForLiveSession();

    const mark = server.operations.length;
    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-a');
    });

    expect(sessionMutationsSince(mark)).toEqual([
      { connectionId: socket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
    ]);
  });

  it.each(['confirmed switch', 'slow rejoin'])('scopes a throttled angle retry during a %s', async (change) => {
    const queueRef = renderApp();
    const socket = await waitForLiveSession();
    server.queueFeed.rateLimitNextBoardPath = true;
    const sends = () => server.operations.filter(({ operationName }) => operationName === 'SetSessionBoardAngle');
    vi.useFakeTimers();
    const pending = currentQueue(queueRef).setSessionBoardPath('kilter/1/10/1,2/30', { angleOnly: true });
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(sends().map(({ outcome }) => outcome)).toEqual(['rate_limited']);

    if (change === 'confirmed switch') {
      let finishSwitch!: () => void;
      activeBoard.setActiveBoard.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishSwitch = () => resolve(true);
          }),
      );
      const boardPath = 'kilter/1/10/1,2/40';
      const joining = currentQueue(queueRef).joinSession('session-2', {
        boardPath,
        expectedBoardPath: boardPath,
        userBoard: activeBoard.stored,
      });
      await act(async () => vi.advanceTimersByTimeAsync(4000));
      expect(socket.joinedSessionId).toBe('session-2');
      expect(currentQueue(queueRef).sessionId).toBe('session-1');
      expect(sends()).toHaveLength(1);
      await act(async () => {
        finishSwitch();
        await vi.advanceTimersByTimeAsync(100);
        await joining;
      });
    } else {
      await act(async () => {
        setOfflineMode(true, 'more');
        await vi.advanceTimersByTimeAsync(100);
      });
      server.queueFeed.joinLatencyMs = 5000;
      await act(async () => {
        setOfflineMode(false, 'more');
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(sends()).toHaveLength(1);
      await act(async () => vi.advanceTimersByTimeAsync(2000));
      expect(sends().map(({ outcome }) => outcome)).toEqual(['rate_limited', 'ok']);
    }
    await pending;
  });

  it('starts the target streams without sending a second join after a confirmed switch', async () => {
    const queueRef = renderApp();
    const socket = await waitForLiveSession();
    const mark = server.operations.length;
    const boardPath = 'kilter/1/10/1,2/40';

    await act(async () => {
      expect(
        await currentQueue(queueRef).joinSession('session-2', {
          boardPath,
          expectedBoardPath: boardPath,
          userBoard: activeBoard.stored,
        }),
      ).toBe(true);
    });
    await waitFor(() => expect(socket.liveSubscriptions.size).toBe(2));
    expect(socket.joinedSessionId).toBe('session-2');
    expect(server.operations.slice(mark).filter(({ operationName }) => operationName.startsWith('Join'))).toEqual([
      { connectionId: socket.connectionId, operationName: 'JoinConfirmedSession', outcome: 'ok' },
    ]);
  });

  it('rejoins the previous room on a fresh connection if an accepted switch loses its reply', async () => {
    const queueRef = renderApp();
    const originalSocket = await waitForLiveSession();
    server.queueFeed.dropNextConfirmedJoinReply = true;
    vi.useFakeTimers();
    const boardPath = 'kilter/1/10/1,2/40';
    const joining = currentQueue(queueRef)
      .joinSession('session-2', {
        boardPath,
        expectedBoardPath: boardPath,
        userBoard: activeBoard.stored,
      })
      .catch((error: unknown) => error);

    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(originalSocket.joinedSessionId).toBe('session-2');
    await act(async () => vi.advanceTimersByTimeAsync(MUTATION_TIMEOUT_MS + 200));
    expect(await joining).toMatchObject({ message: expect.stringContaining('timed out') });
    expect(originalSocket.readyState).toBe(originalSocket.CLOSED);
    expect(server.liveSessionSocket()?.connectionId).not.toBe(originalSocket.connectionId);
    expect(server.liveSessionSocket()?.joinedSessionId).toBe('session-1');
    expect(currentQueue(queueRef).sessionId).toBe('session-1');
    expect(activeBoard.setActiveBoard).not.toHaveBeenCalled();
    expect(sessionStore.setStoredSessionId).not.toHaveBeenCalled();
  });

  it('does not rejoin a crew which switched to Quantum while the saved board remained Kilter', async () => {
    renderApp();
    await waitForLiveSession();
    await act(async () => setOfflineMode(true, 'more'));
    await waitFor(() => expect(server.openSockets()).toHaveLength(0));
    const beforeReconnect = server.operations.length;
    http.request.mockClear();
    http.request.mockImplementation(async (operation: string) =>
      operation.includes('SessionStatus')
        ? { sessionStatus: 'active', sessionRestoreBoardPath: 'quantum/9104/9204/1/35' }
        : {},
    );

    await act(async () => setOfflineMode(false, 'more'));
    await waitFor(() =>
      expect(http.request).toHaveBeenCalledWith(expect.stringContaining('SessionStatus'), { sessionId: 'session-1' }),
    );
    await settleNetwork();

    expect(server.operations.slice(beforeReconnect).map(({ operationName }) => operationName)).not.toContain(
      'JoinSession',
    );
    expect(sessionStore.clearStoredSessionId).not.toHaveBeenCalled();
  });

  it('retires a reconnect accepted for Quantum if visibility closes before its reply', async () => {
    const { queueRef, refresh } = renderAppWithRefresh();
    const originalSocket = await waitForLiveSession();
    await act(async () => setOfflineMode(true, 'more'));
    await waitFor(() => expect(originalSocket.readyState).toBe(originalSocket.CLOSED));

    const quantumPath = 'quantum/9104/9204/1/35';
    http.request.mockImplementation(async (operation: string) =>
      operation.includes('SessionStatus') ? { sessionStatus: 'active', sessionRestoreBoardPath: quantumPath } : {},
    );
    let receiveJoin: (reply: { variables: Record<string, unknown>; release: () => void }) => void = () => {};
    const heldReply = new Promise<{ variables: Record<string, unknown>; release: () => void }>((resolve) => {
      receiveJoin = resolve;
    });
    server.queueFeed.holdNextJoinReply = (variables, release) => receiveJoin({ variables, release });

    rollout.quantumEnabled = true;
    refresh();
    const reconnectMark = server.operations.length;
    await act(async () => setOfflineMode(false, 'more'));
    const { variables, release } = await heldReply;
    expect(variables).toMatchObject({ boardPath: quantumPath, expectedBoardPath: quantumPath, sessionId: 'session-1' });
    const [joiningSocket] = server.openSockets();
    expect(joiningSocket?.joinedSessionId).toBe('session-1');
    expect(joiningSocket?.connectionId).not.toBe(originalSocket.connectionId);

    rollout.quantumEnabled = false;
    refresh();
    await act(async () => {
      const confirming = currentQueue(queueRef).confirmClimbOnWall('climb-on-rejected-reconnect');
      release();
      await confirming.catch(() => {});
    });
    await settleNetwork();

    expect(joiningSocket?.readyState).toBe(joiningSocket?.CLOSED);
    expect(
      server.operations
        .slice(reconnectMark)
        .map(({ operationName }) => operationName)
        .filter((operationName) => operationName !== 'QueueCapabilitiesProbe'),
    ).toEqual(['JoinSession']);
    expect(currentQueue(queueRef).sessionId).toBe('session-1');
    expect(activeBoard.setActiveBoard).not.toHaveBeenCalled();
    expect(sessionStore.clearStoredSessionId).not.toHaveBeenCalled();
    expect(sessionStore.setStoredSessionId).not.toHaveBeenCalled();
  });

  it.each(['pending server join', 'timed-out join', 'rate-limit retry'] as const)(
    'keeps subsequent writes in the confirmed room after an old %s',
    async (oldJoin) => {
      const queueRef = renderApp();
      await waitForLiveSession();
      await act(async () => setOfflineMode(true, 'more'));
      await waitFor(() => expect(server.openSockets()).toHaveLength(0));

      let finishOldJoin: () => void = () => {};
      let oldJoinHeld = false;
      if (oldJoin !== 'rate-limit retry') {
        server.queueFeed.holdNextJoin = (complete) => {
          finishOldJoin = complete;
          oldJoinHeld = true;
        };
      } else {
        server.queueFeed.rateLimitNextJoin = true;
      }
      const mark = server.operations.length;
      vi.useFakeTimers();
      await act(async () => {
        setOfflineMode(false, 'more');
        await vi.advanceTimersByTimeAsync(100);
      });
      const [oldSocket] = server.openSockets();
      if (!oldSocket) {
        throw new Error('Old room JOIN did not open a socket');
      }
      if (oldJoin !== 'rate-limit retry') {
        expect(oldJoinHeld).toBe(true);
      } else {
        expect(server.operations.slice(mark)).toContainEqual({
          connectionId: oldSocket.connectionId,
          operationName: 'JoinSession',
          outcome: 'rate_limited',
        });
      }

      if (oldJoin === 'timed-out join') {
        await act(async () => vi.advanceTimersByTimeAsync(MUTATION_TIMEOUT_MS));
        expect(oldSocket.readyState).toBe(oldSocket.OPEN);
      }

      const boardPath = 'kilter/1/10/1,2/40';
      await act(async () => {
        const joining = currentQueue(queueRef).joinSession('session-2', {
          boardPath,
          expectedBoardPath: boardPath,
          userBoard: activeBoard.stored,
        });
        await vi.advanceTimersByTimeAsync(150);
        expect(await joining).toBe(true);
      });
      const [targetSocket] = server.openSockets();
      if (!targetSocket) {
        throw new Error('Confirmed JOIN did not open the target socket');
      }
      expect(targetSocket.joinedSessionId).toBe('session-2');
      expect(targetSocket.connectionId).not.toBe(oldSocket.connectionId);

      await act(async () => {
        finishOldJoin();
        await vi.advanceTimersByTimeAsync(4000);
        const confirming = currentQueue(queueRef).confirmClimbOnWall('climb-on-new-room');
        await vi.advanceTimersByTimeAsync(100);
        await confirming;
      });
      expect(oldSocket.readyState).toBe(oldSocket.CLOSED);
      expect(targetSocket.joinedSessionId).toBe('session-2');
      expect(
        server.operations
          .slice(mark)
          .filter(
            ({ connectionId, operationName }) =>
              connectionId === targetSocket.connectionId && operationName === 'JoinSession',
          ),
      ).toEqual([]);
      expect(
        server.operations.slice(mark).filter(({ operationName }) => operationName === 'ConfirmClimbOnWall'),
      ).toEqual([{ connectionId: targetSocket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' }]);
    },
  );

  it('re-joins on the new connection after Offline mode on → off, so session mutations land', async () => {
    const queueRef = renderApp();
    const firstSocket = await waitForLiveSession();

    await act(async () => {
      setOfflineMode(true, 'more');
    });
    // Offline mode really talks to no server: the bridge cut the socket.
    await waitFor(() => {
      expect(server.openSockets()).toHaveLength(0);
    });

    await act(async () => {
      setOfflineMode(false, 'more');
    });

    // The session comes back by itself: a fresh connection joins and carries
    // the live queue + session streams again.
    const rejoinedSocket = await waitForLiveSession();
    expect(rejoinedSocket.connectionId).not.toBe(firstSocket.connectionId);

    // FIRE twice, a moment apart, like a climber resting between goes. Both land
    // on the joined connection: no "Must be in a session" from a fresh socket.
    const mark = server.operations.length;
    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-b');
    });
    await settleNetwork();
    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-c');
    });

    expect(sessionMutationsSince(mark)).toEqual([
      { connectionId: rejoinedSocket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
      { connectionId: rejoinedSocket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
    ]);
    expect(toast.showToast).not.toHaveBeenCalledWith('mobile.queue.syncError', 'error');
  });

  it('lands a mutation fired straight after Offline mode goes off on the joined connection', async () => {
    const queueRef = renderApp();
    await waitForLiveSession();

    await act(async () => {
      setOfflineMode(true, 'more');
    });
    await waitFor(() => {
      expect(server.openSockets()).toHaveLength(0);
    });

    // No wait for the re-join: the tap races it and must queue behind it.
    const mark = server.operations.length;
    await act(async () => {
      setOfflineMode(false, 'more');
      await currentQueue(queueRef).confirmClimbOnWall('climb-d');
    });

    const rejoinedSocket = await waitForLiveSession();
    expect(sessionMutationsSince(mark)).toEqual([
      { connectionId: rejoinedSocket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
    ]);
  });

  it('joins on the real connection when the app launched with Offline mode already on', async () => {
    // Restored from the setting before anything mounted: no socket was ever
    // opened, so the bridge has nothing to dispose and the engine starts parked.
    setOfflineMode(true, 'more');
    const queueRef = renderApp();
    await waitFor(() => {
      expect(queueRef.current?.sessionId).toBe('session-1');
    });
    await settleNetwork();
    expect(server.openSockets()).toHaveLength(0);

    await act(async () => {
      setOfflineMode(false, 'more');
    });

    const socket = await waitForLiveSession();
    const mark = server.operations.length;
    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-e');
    });

    expect(sessionMutationsSince(mark)).toEqual([
      { connectionId: socket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
    ]);
    expect(toast.showToast).not.toHaveBeenCalledWith('mobile.queue.syncError', 'error');
  });

  // The engine parks before it binds a client during a backend outage, so it
  // never sees that socket close. A tap still joins on its way out; once that
  // socket idles out, the cached join must not be trusted on the next one.
  it('re-joins when a join made while the engine was parked has idled out', async () => {
    // Fake timers so the 3 s idle hold costs no wall-clock time; they still
    // advance with real time, which the socket round trips and waitFor need.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setDevForcedUnreachable(true);
    const queueRef = renderApp();
    await waitFor(() => {
      expect(queueRef.current?.sessionId).toBe('session-1');
    });
    await settleNetwork();
    expect(server.openSockets()).toHaveLength(0);

    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-f');
    });
    const [tapSocket] = server.openSockets();
    expect(tapSocket?.joinedSessionId).toBe('session-1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WS_LAZY_CLOSE_TIMEOUT_MS + 200);
    });
    expect(server.openSockets()).toHaveLength(0);

    await act(async () => {
      setDevForcedUnreachable(false);
    });

    const socket = await waitForLiveSession();
    expect(socket.connectionId).not.toBe(tapSocket?.connectionId);
    const mark = server.operations.length;
    await act(async () => {
      await currentQueue(queueRef).confirmClimbOnWall('climb-g');
    });
    expect(sessionMutationsSince(mark)).toEqual([
      { connectionId: socket.connectionId, operationName: 'ConfirmClimbOnWall', outcome: 'ok' },
    ]);
  });
});

// The same real stack, a different socket loss (found in QA of #6783). A
// backend deploy closes the session socket while a wall move is in flight.
// graphql-ws re-sends that SetCurrentClimb on the fresh socket, where it beats
// the slow JOIN_SESSION and is refused "Must be in a session"; the rejoin's
// FullSync then shows the climb the climber moved off. The wall used to snap
// back to it, with an "out of sync" toast. Now the move is re-sent once the
// FullSync proves nobody else moved the wall, and the wall never leaves it.
describe('QueueProvider — a wall move in flight across a socket drop', () => {
  const wireClimb = (uuid: string) => ({
    uuid: `climb-${uuid}`,
    name: `Climb ${uuid}`,
    frames: 'p1r12',
    setter_username: 'setter',
    angle: 40,
    ascensionist_count: 0,
    difficulty: 'V3',
    quality_average: '3.0',
    stars: 3,
    difficulty_error: '0.3',
    benchmark_difficulty: null,
  });
  const shadowChaser = { uuid: 'shadow-chaser', climb: wireClimb('shadow-chaser') };
  const lukewarm = { uuid: 'lukewarm', climb: wireClimb('lukewarm') };

  beforeEach(() => {
    server.reset();
    __resetConnectivityStoreForTests();
    bindConnectivityStore({
      probe: async () => 'healthy',
      readDeviceState: async () => ({ device: 'online', deviceReachability: 'reachable' }),
      onOnlineChange: () => {},
    });
    activeBoard.getStoredActiveBoard.mockReset();
    activeBoard.getStoredActiveBoard.mockResolvedValue(activeBoard.stored);
    toast.showToast.mockClear();
    sessionStore.getStoredSessionId.mockReset();
    sessionStore.getStoredSessionId.mockResolvedValue('session-1');
    http.request.mockReset();
    http.request.mockImplementation(async (operation: string) => {
      if (operation.includes('SessionStatus')) {
        return { sessionStatus: 'active', sessionRestoreBoardPath: 'kilter/1/10/1/40' };
      }
      if (operation.includes('GetSessionQueueState')) {
        return { session: { queueState: null } };
      }
      return {};
    });
    server.queueFeed.enabled = true;
    server.queueFeed.queue = [shadowChaser, lukewarm];
    server.queueFeed.current = shadowChaser;
  });

  afterEach(() => {
    cleanup();
    disposeWsClient();
    __resetWsClientLifecycleForTests();
    __resetConnectivityStoreForTests();
    vi.useRealTimers();
  });

  /** A session on Shadow Chaser, then a move to Lukewarm in flight when the server closes the socket. */
  async function moveAcrossASocketDrop(hold: 'unapplied' | 'applied', beforeTheDrop: () => void = () => {}) {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const wallHistory: Array<string | null> = [];
    const { queueRef } = renderAppWithRefresh(wallHistory);
    const firstSocket = await waitForLiveSession();
    await waitFor(() => {
      expect(queueRef.current?.state.currentClimbQueueItem?.uuid).toBe('shadow-chaser');
    });

    server.queueFeed.holdNextSetCurrentClimb = hold;
    server.queueFeed.joinLatencyMs = 400;
    const lukewarmItem = currentQueue(queueRef).state.queue.find((item) => item.uuid === 'lukewarm');
    if (!lukewarmItem) {
      throw new Error('lukewarm is not queued');
    }
    act(() => {
      currentQueue(queueRef).setCurrentClimb(lukewarmItem);
    });
    await waitFor(() => {
      expect(server.operations.some((operation) => operation.outcome === 'held')).toBe(true);
    });
    const movedAt = wallHistory.lastIndexOf('lukewarm');
    const mark = server.operations.length;
    beforeTheDrop();
    act(() => {
      firstSocket.close(1012, 'Service Restart');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    await waitFor(() => {
      expect(server.liveSessionSocket()).not.toBeNull();
    });
    await settleNetwork();
    const setCurrentOutcomes = () =>
      server.operations
        .slice(mark)
        .filter((operation) => operation.operationName === 'SetCurrentClimb')
        .map((operation) => operation.outcome);
    return { queueRef, wallHistory, movedAt, setCurrentOutcomes };
  }

  it('keeps the wall on the move and lands it after the rejoin', async () => {
    const { queueRef, wallHistory, movedAt, setCurrentOutcomes } = await moveAcrossASocketDrop('unapplied');

    await waitFor(() => {
      expect(server.queueFeed.current?.uuid).toBe('lukewarm');
    });
    // graphql-ws's own re-send beat the JOIN and was refused; the provider's
    // re-send after the FullSync landed.
    expect(setCurrentOutcomes()).toEqual(['not_in_session', 'ok']);
    await settleNetwork();
    expect(currentQueue(queueRef).state.currentClimbQueueItem?.uuid).toBe('lukewarm');
    expect(currentQueue(queueRef).state.unconfirmedMove).toBeNull();
    // The wall never went back to the climb the climber left.
    expect(wallHistory.slice(movedAt)).not.toContain('shadow-chaser');
    expect(toast.showToast).not.toHaveBeenCalledWith('mobile.queue.outOfSyncRefreshed', 'error');
    expect(http.request.mock.calls.some(([operation]) => String(operation).includes('GetSessionQueueState'))).toBe(
      false,
    );
  });

  // The move ran on the old socket before it died, then a crewmate put the wall
  // back on Shadow Chaser. The rejoin FullSync shows the climb this phone moved
  // off, but at a later sequence: the crewmate's move stands.
  it('leaves a crewmate’s move back alone when the lost move had already run', async () => {
    const { queueRef, setCurrentOutcomes } = await moveAcrossASocketDrop('applied', () => {
      server.queueFeed.current = shadowChaser;
      server.queueFeed.sequence += 1;
    });

    await waitFor(() => {
      expect(currentQueue(queueRef).state.currentClimbQueueItem?.uuid).toBe('shadow-chaser');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(setCurrentOutcomes()).toEqual(['not_in_session']);
    expect(server.queueFeed.current?.uuid).toBe('shadow-chaser');
    expect(currentQueue(queueRef).state.unconfirmedMove).toBeNull();
    // The wall moved without a tap: the climber is told, as the old resync did.
    expect(toast.showToast).toHaveBeenCalledWith('mobile.queue.outOfSyncRefreshed', 'error');
  });
});
