import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { enqueue, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
const mocks = vi.hoisted(() => ({ offline: false, database: null as object | null }));
vi.mock('../../auth-store', () => ({
  getAuthToken: async () => 'token',
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../jwt-user-id', () => ({ userIdFromJwt: () => 'user-1' }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: mocks.offline }),
}));
import {
  assertSessionExportReady,
  readSessionExportPendingWrites,
  SessionExportNotReadyError,
} from '../session-export-readiness';

let database: TestSqliteDb;
beforeEach(async () => {
  mocks.offline = false;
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
  it.each(['pending', 'dead_letter'])('blocks %s tick and workout writes', async (status) => {
    await enqueue(database, 'boardsesh_ticks', 'create', { sessionId: 'session-1' }, 'tick-1');
    await enqueue(database, 'session_workouts', 'create', { sessionId: 'session-1' }, 'workout-1');
    await database.runAsync('UPDATE pending_mutations SET status = ?', [status]);
    expect(await readSessionExportPendingWrites('session-1')).toEqual({ ticks: 1, workouts: 1 });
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
