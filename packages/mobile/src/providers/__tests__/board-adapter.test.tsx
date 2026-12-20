// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { CLIMB_UPDATE_RECEIPT } from '@boardsesh/graphql/operations/new-climb-feed';
import {
  connectivity,
  credential,
  executeMock,
  httpRequestMock,
  renderBoardAdapter,
  wsMocks,
} from './board-adapter-fixture';
import { notifyWsClientDisposed } from '../../lib/graphql/ws-client-lifecycle';

it('refuses to obtain another WebSocket for a climb edit after the account changes', async () => {
  executeMock.mockImplementation(async (getClient: () => unknown) => {
    getClient();
    credential.generation += 1;
    getClient();
  });
  const adapter = renderBoardAdapter();

  await expect(adapter.executeWs({ query: 'mutation UpdateClimb { updateClimb }' }, { authEpoch: 7 })).rejects.toThrow(
    'Account changed while saving climb',
  );
  expect(wsMocks.getClient).toHaveBeenCalledOnce();
});

it('checks the committed edit over HTTP with the caller cancellation signal', async () => {
  const adapter = renderBoardAdapter({ downloadsEnabled: true });
  const signal = new AbortController().signal;
  const identity = { clientMutationId: 'receipt', boardType: 'spray', climbUuid: 'climb', sprayWallUuid: 'wall' };
  const receipt = { uuid: identity.climbUuid, isDraft: true };
  httpRequestMock.mockResolvedValueOnce({ climbUpdateReceipt: receipt });

  await expect(adapter.readClimbUpdateReceipt?.(identity, signal)).resolves.toEqual(receipt);

  expect(httpRequestMock).toHaveBeenCalledExactlyOnceWith({
    document: CLIMB_UPDATE_RECEIPT,
    variables: identity,
    signal,
  });
  expect(executeMock).not.toHaveBeenCalled();
});

describe('BoardAdapterWrapper offline gating', () => {
  it('provides saveTickOffline when the offline flag is on', () => {
    const adapter = renderBoardAdapter({ downloadsEnabled: true });
    expect(typeof adapter.saveTickOffline).toBe('function');
  });

  it('omits saveTickOffline when the offline flag is off, so useSaveTick falls through to the network', () => {
    const adapter = renderBoardAdapter();
    expect(adapter).toBeDefined();
    expect(adapter.saveTickOffline).toBeUndefined();
    // The rest of the adapter contract is unaffected by the gate.
    expect(adapter.isAuthenticated).toBe(true);
    expect(typeof adapter.executeHttp).toBe('function');
    expect(adapter.supportsClimbStatsOptimism).toBe(true);
  });

  it('multiplexes live stats over the existing singleton WS client', () => {
    const adapter = renderBoardAdapter();
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
    const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);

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
      const adapter = renderBoardAdapter();
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);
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
    const adapter = renderBoardAdapter();
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };

    const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);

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
      const adapter = renderBoardAdapter();
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);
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
      const adapter = renderBoardAdapter();
      const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
      const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);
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
    const adapter = renderBoardAdapter();
    const handlers = { next: vi.fn(), connected: vi.fn(), error: vi.fn() };
    const release = vi.fn();
    wsMocks.subscribe.mockReturnValueOnce(release);
    const unsubscribe = adapter.subscribeClimbStats?.('kilter', 1, handlers);

    notifyWsClientDisposed({} as never);
    expect(release).not.toHaveBeenCalled();
    unsubscribe?.();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
