import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { enqueue, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
const mocks = vi.hoisted(() => ({
  offline: false,
  database: null as object | null,
  userId: 'user-1',
  preferences: new Map<string, unknown>(),
}));
vi.mock('../../preference-store', () => ({
  getPreference: async (key: string) => structuredClone(mocks.preferences.get(key) ?? null),
  setPreference: async (key: string, stored: unknown) => {
    mocks.preferences.set(key, structuredClone(stored));
  },
}));
vi.mock('../../auth-store', () => ({
  getAuthToken: async () => 'token',
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../jwt-user-id', () => ({ userIdFromJwt: () => mocks.userId }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: mocks.offline }),
}));
import {
  assertSessionExportReady,
  readSessionExportPendingWrites,
  SessionExportNotReadyError,
} from '../session-export-readiness';
import { createIntegrationSessionFinalizer } from '../session-finalizer';
import { readIntegrationFinalizationIntents, writeIntegrationFinalizationIntents } from '../session-finalization-store';
import { subscribeIntegrationFinalizationChanges } from '../session-finalization-events';

let database: TestSqliteDb;
beforeEach(async () => {
  mocks.offline = false;
  mocks.userId = 'user-1';
  mocks.preferences.clear();
  database = createTestDatabase();
  await runMigrations(database);
  await stampLocalUserId(database, 'user-1');
  mocks.database = database;
});
afterEach(() => database.close());

async function localTick(uuid: string, sessionId: string | null) {
  await database.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, session_id)
     VALUES (?, 'user-1', 'kilter', 'climb-1', 40, 'send', ?)`,
    [uuid, sessionId],
  );
}

describe('export readiness at the action boundary', () => {
  it('blocks a captured workout before it reaches the outbox, then waits for successful preparation and delivery', async () => {
    vi.useFakeTimers();
    const changed = vi.fn();
    const unsubscribe = subscribeIntegrationFinalizationChanges(changed);
    const prepare = vi
      .fn()
      .mockRejectedValueOnce(new Error('SQLite unavailable'))
      .mockImplementation(async () => {
        await enqueue(database, 'session_workouts', 'create', { sessionId: 'session-1' }, 'workout-1');
      });
    const finalize = vi.fn().mockResolvedValue(undefined);
    const worker = createIntegrationSessionFinalizer({
      read: () => readIntegrationFinalizationIntents('user-1'),
      write: (intents) => writeIntegrationFinalizationIntents('user-1', intents),
      isCurrent: () => true,
      prepareWorkout: prepare,
      assertReady: assertSessionExportReady,
      finalize,
      onAcknowledged: vi.fn(),
      reportError: vi.fn(),
    });
    try {
      await worker.remember('session-1', { sessionId: 'session-1', run: { stages: [] } });
      await vi.advanceTimersByTimeAsync(0);
      expect(prepare).toHaveBeenCalledTimes(1);
      expect(await database.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);
      expect(await readSessionExportPendingWrites('session-1')).toEqual({ finalizing: true, ticks: 0, workouts: 1 });
      await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
      await expect(assertSessionExportReady('other-session')).resolves.toBeUndefined();
      expect(changed).toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5_000);
      expect(prepare).toHaveBeenCalledTimes(2);
      expect((await readIntegrationFinalizationIntents('user-1'))[0].workoutPrepared).toBe(true);
      expect(await readSessionExportPendingWrites('session-1')).toEqual({ finalizing: true, ticks: 0, workouts: 1 });
      expect(finalize).not.toHaveBeenCalled();
      await database.runAsync('DELETE FROM pending_mutations');
      await expect(assertSessionExportReady('session-1')).resolves.toBeUndefined();
      worker.wake(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(finalize).toHaveBeenCalledExactlyOnceWith('session-1');
      expect(await readIntegrationFinalizationIntents('user-1')).toEqual([]);
    } finally {
      worker.stop();
      unsubscribe();
      vi.useRealTimers();
    }
  });
  it('delivers an intent an older build stored as awaiting the retired Strava flag', async () => {
    vi.useFakeTimers();
    // Builds with the strava-integration flag wrote `awaitingFlag: true` for
    // ends captured before flags loaded. Those must deliver, not sit forever.
    mocks.preferences.set('boardsesh_integration_finalizations_v1:user-1', [
      { sessionId: 'legacy-session', workout: null, workoutPrepared: false, nextAttemptAt: 0, awaitingFlag: true },
    ]);
    expect(await readIntegrationFinalizationIntents('user-1')).toEqual([
      { sessionId: 'legacy-session', workout: null, workoutPrepared: false, nextAttemptAt: 0 },
    ]);
    const finalize = vi.fn().mockResolvedValue(undefined);
    const worker = createIntegrationSessionFinalizer({
      read: () => readIntegrationFinalizationIntents('user-1'),
      write: (intents) => writeIntegrationFinalizationIntents('user-1', intents),
      isCurrent: () => true,
      prepareWorkout: vi.fn(),
      assertReady: assertSessionExportReady,
      finalize,
      onAcknowledged: vi.fn(),
      reportError: vi.fn(),
    });
    try {
      worker.wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(finalize).toHaveBeenCalledExactlyOnceWith('legacy-session');
      expect(await readIntegrationFinalizationIntents('user-1')).toEqual([]);
    } finally {
      worker.stop();
      vi.useRealTimers();
    }
  });
  it('reads captured workout readiness only for the current account', async () => {
    await writeIntegrationFinalizationIntents('user-1', [
      {
        sessionId: 'session-1',
        workout: { sessionId: 'session-1', run: { stages: [] } },
        workoutPrepared: false,
        nextAttemptAt: 0,
      },
    ]);
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
    mocks.userId = 'other-user';
    await stampLocalUserId(database, 'other-user');
    await expect(assertSessionExportReady('session-1')).resolves.toBeUndefined();
  });
  it('fails closed when a stored workout belongs to a different session', async () => {
    await writeIntegrationFinalizationIntents('user-1', [
      {
        sessionId: 'session-1',
        workout: { sessionId: 'different-session', run: { stages: [] } },
        workoutPrepared: false,
        nextAttemptAt: 0,
      },
    ]);
    await expect(assertSessionExportReady('session-1')).rejects.toThrow('Invalid integration workout snapshot');
  });
  it.each(['pending', 'dead_letter'])('blocks %s tick and workout writes', async (status) => {
    await enqueue(database, 'boardsesh_ticks', 'create', { sessionId: 'session-1' }, 'tick-1');
    await enqueue(database, 'session_workouts', 'create', { sessionId: 'session-1' }, 'workout-1');
    await database.runAsync('UPDATE pending_mutations SET status = ?', [status]);
    expect(await readSessionExportPendingWrites('session-1')).toEqual({ finalizing: false, ticks: 1, workouts: 1 });
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
    await expect(assertSessionExportReady('session-2')).resolves.toBeUndefined();
  });
  it.each(['update', 'delete'] as const)('resolves a queued %s from its local tick UUID', async (operation) => {
    await localTick('tick-1', 'session-1');
    await enqueue(database, 'boardsesh_ticks', operation, { uuid: 'tick-1' }, 'edit-1');
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
    await expect(assertSessionExportReady('session-2')).resolves.toBeUndefined();
  });
  it('blocks an unresolved delete until it is delivered or explicitly resolved', async () => {
    await enqueue(database, 'boardsesh_ticks', 'delete', { uuid: 'missing-local-tick' }, 'delete-1');
    await database.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
    await expect(assertSessionExportReady('any-session')).rejects.toBeInstanceOf(SessionExportNotReadyError);
    await database.runAsync('DELETE FROM pending_mutations');
    await expect(assertSessionExportReady('any-session')).resolves.toBeUndefined();
  });
  it('ignores a standalone tick edit with a known null session', async () => {
    await localTick('standalone', null);
    await enqueue(database, 'boardsesh_ticks', 'update', { uuid: 'standalone' }, 'edit-1');
    await expect(assertSessionExportReady('session-1')).resolves.toBeUndefined();
  });
  it('does not turn a corrupt or unreadable outbox into a ready session', async () => {
    await enqueue(database, 'boardsesh_ticks', 'create', { sessionId: 'session-1' }, 'tick-1');
    await database.runAsync("UPDATE pending_mutations SET payload = 'broken-json'");
    await expect(assertSessionExportReady('session-1')).rejects.toThrow();
    await database.runAsync('DROP TABLE pending_mutations');
    await expect(assertSessionExportReady('session-1')).rejects.toThrow();
  });
  it('does not read another account’s outbox as ready', async () => {
    await stampLocalUserId(database, 'other-user');
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
  });
  it('requires an online, readable outbox', async () => {
    mocks.offline = true;
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
    mocks.offline = false;
    mocks.database = null;
    await expect(assertSessionExportReady('session-1')).rejects.toBeInstanceOf(SessionExportNotReadyError);
  });
});
