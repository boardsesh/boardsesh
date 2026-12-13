// @vitest-environment jsdom
// Delivery metadata is covered by offline-write-context.test.ts; keep these unit tests native-free.
vi.mock('../../offline/offline-write-context', () => ({
  readOfflineWriteRelease: () => ({
    platform: 'ios',
    appVersion: null,
    runtimeVersion: null,
    updateId: null,
    isEmbedded: null,
    branch: null,
  }),
  enqueueMeasuredMutation: async (...args: Parameters<typeof import('@boardsesh/offline-sync').enqueue>) =>
    (await import('@boardsesh/offline-sync')).enqueue(...args),
}));

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { BoardAdapter } from '@boardsesh/board-react';
import { OFFLINE_LOCAL_WRITE_BUDGET_MS, beginGlobalPurge } from '@boardsesh/offline-sync';

const wsMocks = vi.hoisted(() => ({
  getClient: vi.fn(),
  on: vi.fn(() => vi.fn()),
  subscribe: vi.fn((_request: unknown, _handlers: { complete: () => void }) => vi.fn()),
}));
wsMocks.getClient.mockReturnValue({ on: wsMocks.on, subscribe: wsMocks.subscribe });

// Controllable connectivity store (#4862). `effectiveOffline` is read
// synchronously by the stats-subscription gate; `emit` changes the snapshot AND
// notifies subscribers, like a real snapshot change.
const connectivity = vi.hoisted(() => {
  let effectiveOffline = false;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => ({
      effectiveOffline,
      reason: effectiveOffline ? 'backend_unreachable' : null,
      backend: effectiveOffline ? 'unreachable' : 'reachable',
      device: 'online',
    }),
    /** Change the snapshot without notifying — models an outage starting while
     *  a retry timer is already armed. */
    setOffline: (next: boolean) => {
      effectiveOffline = next;
    },
    emit: (next: boolean) => {
      effectiveOffline = next;
      for (const listener of listeners) listener();
    },
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    listenerCount: () => listeners.size,
    reset: () => {
      effectiveOffline = false;
      listeners.clear();
    },
  };
});

// BoardAdapterWrapper is the mobile flag boundary for the tick dual-write:
// `saveTickOffline` must only exist on the adapter when the offline engine is
// on — the shared useSaveTick optional-chains it, so `undefined` IS the
// pre-offline direct network save.

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// Capture the adapter at the provider boundary instead of consuming the real
// context: the workspace's @boardsesh/board-react resolves its own React copy
// under vitest, so its useContext can't read a context created by this test's
// renderer. The wrapper's contract is the `value` it provides — asserting on
// the captured value covers exactly that.
let capturedAdapter: BoardAdapter | undefined;
vi.mock('@boardsesh/board-react', () => ({
  BoardAdapterProvider: ({ value, children }: { value: BoardAdapter; children: ReactNode }) => {
    capturedAdapter = value;
    return children;
  },
}));

vi.mock('expo-crypto', () => ({
  randomUUID: () => 'uuid-fixed',
}));

const executeMock = vi.hoisted(() => vi.fn());
vi.mock('@boardsesh/graphql-client', () => ({ execute: executeMock }));

vi.mock('../auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));

vi.mock('../queue-provider', () => ({
  useQueueSessionId: () => ({ sessionId: 'session-1' }),
}));

vi.mock('../toast-provider', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

let offlineEnabled = false;
vi.mock('../feature-flags-provider', () => ({
  useOfflineDownloadsEnabled: () => offlineEnabled,
}));

vi.mock('../../db', () => ({
  getDatabaseHandle: () => ({ tag: 'db' }),
}));

// The sync cycle must run on the offline-sync client (the one with a hard
// request deadline), never on the interactive client behind `executeHttp`: a
// fetch that never resolves would hold runSync's single-flight latch forever.
const offlineSyncRequestMock = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: vi.fn() }),
  getOfflineSyncHttpClient: () => ({ request: offlineSyncRequestMock }),
}));

const credential = vi.hoisted(() => ({ generation: 7 }));
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => credential.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === credential.generation,
}));

vi.mock('../../lib/graphql/ws-client', () => ({
  getWsClient: wsMocks.getClient,
}));

vi.mock('../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: connectivity.getSnapshot,
  subscribeConnectivity: connectivity.subscribe,
}));

const reportHandledErrorMock = vi.hoisted(() => vi.fn());
vi.mock('../../lib/error-reporting', () => ({
  reportHandledError: reportHandledErrorMock,
}));

const trackMock = vi.hoisted(() => vi.fn());
vi.mock('../../lib/analytics', () => ({ track: trackMock }));

const isOnlineMock = vi.hoisted(() => vi.fn(() => true));
const drainMutationQueueMock = vi.hoisted(() => vi.fn(async () => {}));
const triggerSyncMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/offline-sync-adapter', () => ({
  drainMutationQueue: drainMutationQueueMock,
  subscribeMutationDelivery: vi.fn(() => () => {}),
  isOnline: isOnlineMock,
  triggerSync: triggerSyncMock,
}));

// The sync cycle's collaborators. `snapshotSource` is the one that must reach
// triggerSync: without it the pull paged-crawls an enabled-but-undownloaded
// scope and permanently disqualifies the snapshot path for it.
const snapshotSourceMock = vi.hoisted(() => ({ tag: 'snapshot-source' }));
vi.mock('../../offline/use-snapshot-source', () => ({
  useSnapshotSource: () => snapshotSourceMock,
}));

vi.mock('../../settings', () => ({ getSetting: vi.fn(() => ['kilter']) }));

const syncCollaboratorMocks = vi.hoisted(() => ({
  setSyncProgress: vi.fn(),
  notifyBootstrapMetadataChanged: vi.fn(),
  notifyScopeDownloadComplete: vi.fn(),
}));
vi.mock('../../sync', () => syncCollaboratorMocks);

type TickWrites = typeof import('../../hooks/use-offline-mutations');
const writeTickLocalMock = vi.hoisted(() => vi.fn<TickWrites['writeTickLocal']>());
const enqueueTickOutboxOnlyMock = vi.hoisted(() => vi.fn<TickWrites['enqueueTickOutboxOnly']>());
vi.mock('../../hooks/use-offline-mutations', () => ({
  writeTickLocal: writeTickLocalMock,
  enqueueTickOutboxOnly: enqueueTickOutboxOnlyMock,
}));

import { SHARED_EVENTS } from '@boardsesh/analytics';
import { notifyWsClientDisposed } from '../../lib/graphql/ws-client-lifecycle';
import { BoardAdapterWrapper } from '../board-adapter';

beforeEach(() => {
  vi.clearAllMocks();
  // vi.clearAllMocks() only clears the spy; the listener set and the offline
  // flag live outside it.
  connectivity.reset();
  offlineEnabled = false;
  credential.generation = 7;
  executeMock.mockReset();
  capturedAdapter = undefined;
  isOnlineMock.mockReturnValue(true);
  writeTickLocalMock.mockResolvedValue(undefined);
  enqueueTickOutboxOnlyMock.mockResolvedValue(undefined);
});

it('refuses to obtain another WebSocket for a climb edit after the account changes', async () => {
  executeMock.mockImplementation(async (getClient: () => unknown) => {
    getClient();
    credential.generation += 1;
    getClient();
  });
  render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);

  await expect(
    capturedAdapter?.executeWs({ query: 'mutation UpdateClimb { updateClimb }' }, { authEpoch: 7 }),
  ).rejects.toThrow('Account changed while saving climb');
  expect(wsMocks.getClient).toHaveBeenCalledOnce();
});

describe('BoardAdapterWrapper offline gating', () => {
  it('provides saveTickOffline when the offline flag is on', () => {
    offlineEnabled = true;
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    expect(typeof capturedAdapter?.saveTickOffline).toBe('function');
  });

  it('omits saveTickOffline when the offline flag is off, so useSaveTick falls through to the network', () => {
    offlineEnabled = false;
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    expect(capturedAdapter).toBeDefined();
    expect(capturedAdapter?.saveTickOffline).toBeUndefined();
    // The rest of the adapter contract is unaffected by the gate.
    expect(capturedAdapter?.isAuthenticated).toBe(true);
    expect(typeof capturedAdapter?.executeHttp).toBe('function');
    expect(capturedAdapter?.supportsClimbStatsOptimism).toBe(true);
  });

  it('multiplexes live stats over the existing singleton WS client', () => {
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
    const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);

    expect(wsMocks.getClient).toHaveBeenCalledTimes(1);
    expect(wsMocks.on).toHaveBeenCalledWith('connected', handlers.connected);
    expect(wsMocks.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { boardType: 'kilter', layoutId: 1 } }),
      expect.objectContaining({ error: expect.any(Function) }),
    );
    expect(typeof unsubscribe).toBe('function');
  });

  it('cancels a scheduled stats retry when disposed before the timer fires', () => {
    vi.useFakeTimers();
    try {
      render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);
      const subscriptionHandlers = wsMocks.subscribe.mock.calls.at(-1)?.[1] as { complete: () => void } | undefined;

      expect(subscriptionHandlers).toBeDefined();
      subscriptionHandlers?.complete();
      unsubscribe?.();
      vi.advanceTimersByTime(1_000);

      expect(wsMocks.subscribe).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  // Issue #4862. Live climb stats need a reachable backend: during an outage
  // the subscribe can only fail and the exponential ladder just wakes the
  // socket for nothing, so the subscription parks on the connectivity store
  // instead and resumes on the edge back to reachable.
  it('defers the initial stats subscribe during an outage and resumes on the edge', () => {
    connectivity.setOffline(true);
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };

    const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);

    expect(wsMocks.subscribe).not.toHaveBeenCalled();
    expect(connectivity.listenerCount()).toBe(1);

    connectivity.emit(false);
    expect(wsMocks.subscribe).toHaveBeenCalledTimes(1);

    // Cleanup drops the store listener, so a later flip cannot resurrect a
    // subscription for a disposed consumer.
    unsubscribe?.();
    expect(connectivity.listenerCount()).toBe(0);
    connectivity.emit(true);
    connectivity.emit(false);
    expect(wsMocks.subscribe).toHaveBeenCalledTimes(1);
  });

  it('arms no stats retry timer while offline, and resubscribes exactly once when the backend returns', () => {
    vi.useFakeTimers();
    try {
      render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);
      const subscriptionHandlers = wsMocks.subscribe.mock.calls.at(-1)?.[1] as { complete: () => void } | undefined;
      expect(wsMocks.subscribe).toHaveBeenCalledTimes(1);

      // The backend goes down, then the stream completes: no timer is armed, so
      // 60s pass without a single retry.
      connectivity.setOffline(true);
      subscriptionHandlers?.complete();
      vi.advanceTimersByTime(60_000);
      expect(wsMocks.subscribe).toHaveBeenCalledTimes(1);

      // One resubscribe on the edge back to reachable...
      connectivity.emit(false);
      expect(wsMocks.subscribe).toHaveBeenCalledTimes(2);
      // ...and no more from the store's other snapshot changes.
      connectivity.emit(false);
      expect(wsMocks.subscribe).toHaveBeenCalledTimes(2);

      unsubscribe?.();
    } finally {
      vi.useRealTimers();
    }
  });
});

// Issue #6766. Offline mode disposes the client the stream runs on, and
// graphql-ws opens a fresh socket for any new operation on a disposed client.
// The stream must let go of it and come back on the replacement.
describe('BoardAdapterWrapper live stats across a client dispose', () => {
  type StatsSink = { next: (result: unknown) => void; error: (error: unknown) => void; complete: () => void };

  function makeMockClient() {
    const release = vi.fn();
    const unbindConnected = vi.fn();
    const sinks: StatsSink[] = [];
    const client = {
      on: vi.fn(() => unbindConnected),
      subscribe: vi.fn((_request: unknown, sink: StatsSink) => {
        sinks.push(sink);
        return release;
      }),
    };
    return { client, release, unbindConnected, sinks };
  }

  it('releases the disposed client and resubscribes on the replacement after the outage', () => {
    const disposedClient = makeMockClient();
    const replacementClient = makeMockClient();
    wsMocks.getClient.mockReturnValue(disposedClient.client);
    try {
      render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);
      expect(disposedClient.client.subscribe).toHaveBeenCalledTimes(1);
      expect(disposedClient.client.on).toHaveBeenCalledWith('connected', handlers.connected);

      // Offline mode on: the store goes offline, then the bridge disposes.
      connectivity.setOffline(true);
      notifyWsClientDisposed(disposedClient.client as never);
      expect(disposedClient.release).toHaveBeenCalledTimes(1);
      expect(disposedClient.unbindConnected).toHaveBeenCalledTimes(1);

      // Offline mode off: the next getWsClient() is the replacement.
      wsMocks.getClient.mockReturnValue(replacementClient.client);
      connectivity.emit(false);
      expect(replacementClient.client.subscribe).toHaveBeenCalledTimes(1);
      expect(replacementClient.client.on).toHaveBeenCalledWith('connected', handlers.connected);
      expect(disposedClient.client.subscribe).toHaveBeenCalledTimes(1);

      // graphql-ws completes the released stream late. That must not stop the
      // replacement's stream or arm a retry.
      disposedClient.sinks[0]?.complete();
      replacementClient.sinks[0]?.next({ data: { climbStatsUpdated: { climbUuid: 'climb-1' } } });
      expect(handlers.next).toHaveBeenCalledWith({ climbUuid: 'climb-1' });
      unsubscribe?.();
      expect(replacementClient.release).toHaveBeenCalledTimes(1);
      expect(replacementClient.unbindConnected).toHaveBeenCalledTimes(1);
    } finally {
      wsMocks.getClient.mockReturnValue({ on: wsMocks.on, subscribe: wsMocks.subscribe });
    }
  });

  it('ignores a dispose of a client the stream is not on', () => {
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
    const release = vi.fn();
    wsMocks.subscribe.mockReturnValueOnce(release);
    const unsubscribe = capturedAdapter?.subscribeClimbStats?.('kilter', 1, handlers);

    notifyWsClientDisposed({} as never);
    expect(release).not.toHaveBeenCalled();
    unsubscribe?.();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

// Issue #4315. A local write that throws used to drop the send outright:
// saveTickOffline returned null, useSaveTick fell through to a direct network
// save, and offline that save failed. Now the catch tries the outbox row alone,
// so the send still reaches the server on the next drain — and every exit emits
// exactly one event saying which of the two happened.
describe('BoardAdapterWrapper tick degrade + telemetry', () => {
  function makeVariables() {
    return { input: { climbUuid: 'climb-1', angle: 40 } } as unknown as Parameters<
      NonNullable<BoardAdapter['saveTickOffline']>
    >[0];
  }

  async function saveTick(variables = makeVariables(), queryClient = { invalidateQueries: vi.fn() }) {
    offlineEnabled = true;
    render(<BoardAdapterWrapper>{null}</BoardAdapterWrapper>);
    const executeHttp = vi.fn();
    const savedTick = await capturedAdapter?.saveTickOffline?.(variables, {
      queryClient,
      executeHttp,
    } as never);
    return { savedTick, queryClient, executeHttp };
  }

  /** The `drainQueue` callback triggerSync was handed (5th positional arg). */
  function drainQueueArgument(): () => unknown {
    const triggerSyncCall = triggerSyncMock.mock.calls[0] as unknown[] | undefined;
    expect(triggerSyncCall).toBeDefined();
    return triggerSyncCall?.[4] as () => unknown;
  }

  // The third argument triggerSync received (and the one drainQueue closes
  // over) must be a fetch built on the offline-sync client: invoking it hits
  // that client's `request`, never the interactive `executeHttp`.
  async function expectSyncFetchIsTheOfflineSyncClient(executeHttp: ReturnType<typeof vi.fn>): Promise<void> {
    const syncFetch = triggerSyncMock.mock.calls[0]?.[2] as
      | ((query: string, variables?: Record<string, unknown>) => Promise<unknown>)
      | undefined;
    expect(typeof syncFetch).toBe('function');
    await syncFetch?.('query Probe { ok }', { probe: true });
    expect(offlineSyncRequestMock).toHaveBeenCalledWith('query Probe { ok }', { probe: true }, undefined);
    expect(executeHttp).not.toHaveBeenCalled();
  }

  // The contract that stops one send being delivered twice: the local write, the
  // queued replay and useSaveTick's network fall-through all carry this uuid, and
  // the server's saveTick returns the existing row for a repeat.
  it('stamps input.uuid with the generated tick uuid before the write, on the success path', async () => {
    const variables = makeVariables();

    const { savedTick } = await saveTick(variables);

    expect(variables.input.uuid).toBe('uuid-fixed');
    expect(savedTick?.uuid).toBe('uuid-fixed');
    // Stamped BEFORE the write, not after it.
    expect(writeTickLocalMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ uuid: 'uuid-fixed' }),
      'uuid-fixed',
      expect.objectContaining({ deadlineMs: expect.any(Number) }),
    );
  });

  it('stamps input.uuid on the failure path too, so the fall-through cannot double-deliver', async () => {
    writeTickLocalMock.mockRejectedValue(new Error('disk I/O error'));
    enqueueTickOutboxOnlyMock.mockRejectedValue(new Error('disk I/O error'));
    const variables = makeVariables();

    await saveTick(variables);

    expect(variables.input.uuid).toBe('uuid-fixed');
  });

  it('keeps one deadline and the original uuid through both attempts and online fall-through', async () => {
    const variables = makeVariables();
    variables.input.uuid = 'same-tick';
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    enqueueTickOutboxOnlyMock.mockRejectedValue(new Error('still locked'));
    const { savedTick } = await saveTick(variables);
    expect(savedTick).toBeNull();
    expect(variables.input.uuid).toBe('same-tick');
    expect(writeTickLocalMock.mock.calls[0][2]).toBe('same-tick');
    expect(enqueueTickOutboxOnlyMock.mock.calls[0][2]).toBe('same-tick');
    expect(enqueueTickOutboxOnlyMock.mock.calls[0][3]).toBe(writeTickLocalMock.mock.calls[0][3]);
    expect(triggerSyncMock).not.toHaveBeenCalled();
  });

  it('skips the fallback when the full write used up the deadline', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      writeTickLocalMock.mockImplementationOnce(async () => {
        clock.mockReturnValue(1_000 + OFFLINE_LOCAL_WRITE_BUDGET_MS);
        throw new Error('database is locked');
      });
      const { savedTick } = await saveTick();
      expect(savedTick).toBeNull();
      expect(enqueueTickOutboxOnlyMock).not.toHaveBeenCalled();
      expect(triggerSyncMock).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it('stops before the fallback or direct save when the account changes while waiting', async () => {
    writeTickLocalMock.mockImplementationOnce(async () => {
      credential.generation += 1;
      throw new Error('database is locked');
    });
    await expect(saveTick()).rejects.toThrow('Account changed');
    expect(enqueueTickOutboxOnlyMock).not.toHaveBeenCalled();
    expect(triggerSyncMock).not.toHaveBeenCalled();
  });

  it('preserves the tick when storage compaction interrupts catalogue work', async () => {
    writeTickLocalMock.mockImplementationOnce(async () => {
      beginGlobalPurge('compaction');
      throw new Error('database is locked');
    });
    enqueueTickOutboxOnlyMock.mockResolvedValueOnce(undefined);
    const { savedTick } = await saveTick();
    expect(savedTick?.uuid).toBe('uuid-fixed');
    expect(enqueueTickOutboxOnlyMock).toHaveBeenCalledOnce();
  });

  it('does not hand off to the network after a wipe during the fallback', async () => {
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    enqueueTickOutboxOnlyMock.mockImplementationOnce(async () => {
      beginGlobalPurge();
      throw new Error('still locked');
    });
    await expect(saveTick()).rejects.toThrow('Account changed');
    expect(triggerSyncMock).not.toHaveBeenCalled();
  });

  it('degrades to an outbox-only row and reports the tick as queued', async () => {
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    isOnlineMock.mockReturnValue(false);

    const { savedTick, queryClient, executeHttp } = await saveTick();

    expect(enqueueTickOutboxOnlyMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ uuid: 'uuid-fixed' }),
      'uuid-fixed',
      expect.objectContaining({ deadlineMs: expect.any(Number) }),
    );
    // Same saved-tick shape as a clean offline save: useSaveTick treats it as
    // `delivery: 'queued'` and the delivery subscription keys on the same uuid.
    expect(savedTick).toMatchObject({ uuid: 'uuid-fixed', climbUuid: 'climb-1', angle: 40 });
    expect(trackMock).toHaveBeenCalledWith(SHARED_EVENTS.OfflineTickLocalWriteFailed, {
      isLockError: true,
      wasOffline: true,
      error: expect.any(String),
      outcome: 'queued',
    });
    // No local tick row exists, so the badge query's JOIN returns 0 either way —
    // invalidating it would be a no-op that reads as intent.
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    // The queued row should not wait for the next app-driven trigger — and the
    // cycle pulls as well as drains, so the stats row the server grades for the
    // tick's angle reaches SQLite (issue #4798). The drain now happens through
    // the callback triggerSync was handed.
    expect(triggerSyncMock).toHaveBeenCalledTimes(1);
    expect(drainMutationQueueMock).not.toHaveBeenCalled();
    drainQueueArgument()();
    expect(drainMutationQueueMock).toHaveBeenCalledWith({ tag: 'db' }, queryClient, expect.any(Function));
    await expectSyncFetchIsTheOfflineSyncClient(executeHttp);
  });

  it('runs a full drain-then-pull cycle after a clean local write', async () => {
    const { queryClient, executeHttp } = await saveTick();

    // Both the single-climb badge and list batch must see the committed tick
    // while offline, when neither the drain nor the pull can refresh them.
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climb-1'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'list'] });

    // A bare drain would push the tick and stop, leaving the climb list showing
    // the pre-tick grade on a downloaded board until the next foreground sync.
    expect(triggerSyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncMock).toHaveBeenCalledWith(
      { tag: 'db' },
      queryClient,
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
      // The same option bag use-board-downloads hands the scheduler: dropping
      // any of these silently degrades the Settings sync row or the snapshot
      // path, so every one is pinned by identity.
      {
        onProgress: syncCollaboratorMocks.setSyncProgress,
        onBootstrapMetadataChanged: syncCollaboratorMocks.notifyBootstrapMetadataChanged,
        onScopeDownloadComplete: syncCollaboratorMocks.notifyScopeDownloadComplete,
        snapshotSource: snapshotSourceMock,
      },
    );
    expect(drainMutationQueueMock).not.toHaveBeenCalled();
    drainQueueArgument()();
    expect(drainMutationQueueMock).toHaveBeenCalledWith({ tag: 'db' }, queryClient, expect.any(Function));
    await expectSyncFetchIsTheOfflineSyncClient(executeHttp);
  });

  it('falls through to the network when the degrade also fails', async () => {
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    enqueueTickOutboxOnlyMock.mockRejectedValue(new Error('still locked'));
    isOnlineMock.mockReturnValue(false);

    const { savedTick } = await saveTick();

    expect(savedTick).toBeNull();
    // Nothing was queued, so there is nothing to drain or pull.
    expect(triggerSyncMock).not.toHaveBeenCalled();
    expect(drainMutationQueueMock).not.toHaveBeenCalled();
  });

  it('reports fell_through when the degrade also fails', async () => {
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    enqueueTickOutboxOnlyMock.mockRejectedValue(new Error('still locked'));
    isOnlineMock.mockReturnValue(false);

    const { savedTick } = await saveTick();

    expect(savedTick).toBeNull();
    expect(trackMock).toHaveBeenCalledWith(
      SHARED_EVENTS.OfflineTickLocalWriteFailed,
      expect.objectContaining({ outcome: 'fell_through' }),
    );
  });

  // The terminal-event invariant: one failed local write, one event, whichever
  // exit it takes. Anything else makes the loss rate unreadable.
  it.each([
    ['the degrade succeeds', undefined],
    ['the degrade fails', new Error('still locked')],
  ])('emits exactly one Offline Tick Local Write Failed when %s', async (_label, fallbackError) => {
    writeTickLocalMock.mockRejectedValue(new Error('database is locked'));
    if (fallbackError) enqueueTickOutboxOnlyMock.mockRejectedValue(fallbackError);

    await saveTick();

    const tickFailureEvents = trackMock.mock.calls.filter(
      ([eventName]) => eventName === SHARED_EVENTS.OfflineTickLocalWriteFailed,
    );
    expect(tickFailureEvents).toHaveLength(1);
  });

  it.each([
    ['a lock error while offline', new Error('database is locked'), false, true, true],
    ['a lock error while online', new Error('database is locked'), true, false, true],
    ['a non-lock error while offline', new Error('disk I/O error'), false, true, false],
    ['a non-lock error while online', new Error('disk I/O error'), true, false, false],
  ])('tags %s', async (_label, error, online, expectedWasOffline, expectedIsLockError) => {
    isOnlineMock.mockReturnValue(online);
    writeTickLocalMock.mockRejectedValue(error);

    await saveTick();

    expect(reportHandledErrorMock).toHaveBeenCalledWith(
      // The ORIGINAL error object by identity — the ladder rethrows without
      // wrapping, so the existing 90-day Sentry aggregate does not fork.
      error,
      expect.objectContaining({
        tags: {
          source: 'offline-sync',
          // Unchanged so the existing 90-day Sentry trend stays comparable.
          kind: 'tick-local-write',
          was_offline: expectedWasOffline,
          is_lock_error: expectedIsLockError,
          outcome: 'queued',
        },
      }),
    );
    expect(trackMock).toHaveBeenCalledWith(SHARED_EVENTS.OfflineTickLocalWriteFailed, {
      isLockError: expectedIsLockError,
      wasOffline: expectedWasOffline,
      error: expect.any(String),
      outcome: 'queued',
    });
  });

  it('emits nothing when the local write succeeds', async () => {
    await saveTick();

    expect(reportHandledErrorMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalled();
    expect(enqueueTickOutboxOnlyMock).not.toHaveBeenCalled();
  });
});
