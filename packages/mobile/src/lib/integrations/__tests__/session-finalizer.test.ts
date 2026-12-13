import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutRunRecord } from '../../workout-run-store';
import { createIntegrationSessionFinalizer, type IntegrationFinalizationIntent } from '../session-finalizer';
import { registerIntegrationSessionEndCapture, rememberIntegrationSessionEnd } from '../session-finalization-events';

let stored: IntegrationFinalizationIntent[];
let current: boolean;
let ready: boolean;
let enabled: boolean;
const finalize = vi.fn();
const prepareWorkout = vi.fn();
const acknowledged = vi.fn();
const active: Array<ReturnType<typeof createIntegrationSessionFinalizer>> = [];
function worker() {
  const instance = createIntegrationSessionFinalizer({
    read: async () => structuredClone(stored),
    write: async (intents) => {
      stored = structuredClone(intents);
    },
    isCurrent: () => current,
    canDeliver: () => enabled,
    assertReady: async () => {
      if (!ready) throw new Error('Unsaved changes');
    },
    prepareWorkout,
    finalize,
    onAcknowledged: acknowledged,
    reportError: vi.fn(),
  });
  active.push(instance);
  return instance;
}
async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}
beforeEach(() => {
  vi.useFakeTimers();
  stored = [];
  current = true;
  ready = true;
  enabled = true;
  finalize.mockReset().mockResolvedValue(undefined);
  prepareWorkout.mockReset().mockResolvedValue(undefined);
  acknowledged.mockReset();
});
afterEach(() => {
  active.splice(0).forEach((instance) => instance.stop());
  vi.useRealTimers();
});

describe('durable integration finalization', () => {
  it('persists recovery before flags resolve, then delivers only after resolved true', async () => {
    enabled = false;
    const instance = worker();
    let resolved = false;
    const pending = rememberIntegrationSessionEnd('cold-session').then(() => {
      resolved = true;
    });
    await flush();
    expect(resolved).toBe(false);
    const unregister = registerIntegrationSessionEndCapture((sessionId) => instance.remember(sessionId, null, true));
    await pending;
    expect(stored[0]).toMatchObject({ sessionId: 'cold-session', awaitingFlag: true });
    expect(finalize).not.toHaveBeenCalled();
    enabled = true;
    await instance.resolveFlag(true);
    await flush();
    expect(finalize).toHaveBeenCalledExactlyOnceWith('cold-session');
    unregister();
  });
  it('drops only provisional unresolved-flag captures when the resolved gate is false', async () => {
    enabled = false;
    const instance = worker();
    await instance.remember('previously-enabled', null);
    await instance.remember('never-enabled', null, true);
    await instance.resolveFlag(false);
    expect(stored.map((intent) => intent.sessionId)).toEqual(['previously-enabled']);
    expect(finalize).not.toHaveBeenCalled();
  });
  it('continues after closing the recap and removes only acknowledged work', async () => {
    const gate = Promise.withResolvers<void>();
    finalize.mockReturnValue(gate.promise);
    const instance = worker();
    const unregister = registerIntegrationSessionEndCapture((sessionId) => instance.remember(sessionId, null));
    await rememberIntegrationSessionEnd('session-1');
    unregister(); // The recap/capture surface goes away; delivery is app-owned.
    await flush();
    expect(stored).toHaveLength(1);
    gate.resolve();
    await flush();
    expect(stored).toEqual([]);
    expect(acknowledged).toHaveBeenCalledWith('session-1');
  });
  it('recovers an offline end after a process restart without a historical scan', async () => {
    ready = false;
    const first = worker();
    await first.remember('session-1', null);
    await flush();
    expect(finalize).not.toHaveBeenCalled();
    first.stop();
    ready = true;
    const restarted = worker();
    restarted.wake();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(finalize).toHaveBeenCalledExactlyOnceWith('session-1');
    expect(stored).toEqual([]);
  });
  it('does not let local delivery bypass a remote retry deadline', async () => {
    finalize.mockRejectedValueOnce(new Error('503'));
    const instance = worker();
    await instance.remember('session-1', null);
    await flush();
    instance.wake(true);
    await flush();
    expect(finalize).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(finalize).toHaveBeenCalledTimes(2);
  });
  it('retries a transient 503 with bounded backoff and retains exhausted work', async () => {
    finalize.mockRejectedValue(new Error('503'));
    await worker().remember('session-1', null);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(finalize).toHaveBeenCalledTimes(3);
    expect(stored).toHaveLength(1);
    finalize.mockResolvedValue(undefined);
    const restarted = worker();
    restarted.wake();
    await flush();
    expect(finalize).toHaveBeenCalledTimes(4);
    expect(stored).toEqual([]);
  });
  it('captures a remote crew end and prepares its final workout before readiness', async () => {
    const instance = worker();
    const snapshot = { sessionId: 'crew-session' } as WorkoutRunRecord;
    const preparation = Promise.withResolvers<void>();
    prepareWorkout.mockReturnValue(preparation.promise);
    const unregister = registerIntegrationSessionEndCapture((sessionId) => instance.remember(sessionId, snapshot));
    await rememberIntegrationSessionEnd('crew-session');
    await flush();
    expect(prepareWorkout).toHaveBeenCalledWith(snapshot);
    expect(finalize).not.toHaveBeenCalled();
    ready = false; // The preparation enqueues a workout which has yet to drain.
    preparation.resolve();
    await flush();
    expect(stored[0].workoutPrepared).toBe(true);
    expect(finalize).not.toHaveBeenCalled();
    ready = true;
    instance.wake(true);
    await flush();
    expect(finalize).toHaveBeenCalledExactlyOnceWith('crew-session');
    unregister();
  });
  it('keeps workout preparation pending while its local database owner is unsettled', async () => {
    const instance = worker();
    const snapshot = { sessionId: 'session-1' } as WorkoutRunRecord;
    prepareWorkout.mockRejectedValueOnce(new Error('Database owner mismatch'));
    await instance.remember('session-1', snapshot);
    await flush();
    expect(stored[0].workoutPrepared).toBe(false);
    expect(finalize).not.toHaveBeenCalled();
    instance.wake(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(prepareWorkout).toHaveBeenCalledTimes(2);
    expect(finalize).toHaveBeenCalledExactlyOnceWith('session-1');
  });
  it('does not acknowledge an old account response or drain it as the next account', async () => {
    const gate = Promise.withResolvers<void>();
    finalize.mockReturnValue(gate.promise);
    await worker().remember('session-1', null);
    await flush();
    current = false;
    gate.resolve();
    await flush();
    expect(stored).toHaveLength(1);
    expect(acknowledged).not.toHaveBeenCalled();
  });
  it('serializes concurrent captured ends without dropping either intent', async () => {
    ready = false;
    const instance = worker();
    await Promise.all([instance.remember('session-1', null), instance.remember('session-2', null)]);
    await flush();
    expect(stored.map((intent) => intent.sessionId)).toEqual(['session-1', 'session-2']);
  });
});
