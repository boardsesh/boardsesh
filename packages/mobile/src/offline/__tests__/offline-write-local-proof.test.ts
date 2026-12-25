import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Crypto from 'expo-crypto';
import type { QueryClient } from '@tanstack/react-query';
import {
  enqueue,
  peekPending,
  readOfflineWriteObservations,
  readOfflineWriteReconciliationCandidates,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

const preferences = vi.hoisted(() => new Map<string, string>());
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => preferences.get(key) ?? null,
    setItem: async (key: string, contents: string) => preferences.set(key, contents),
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../lib/release-context', () => ({ readMobileReleaseContext: () => ({}) }));
vi.mock('../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ reason: 'device_offline', device: 'offline' }),
}));
vi.mock('../../db', () => ({ getDatabaseHandle: () => db }));
vi.mock('../../lib/graphql/client', () => ({ getOfflineSyncHttpClient: vi.fn() }));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
vi.mock('../../lib/clock', () => ({ nowMs: () => Date.UTC(2026, 0, 2) }));
vi.mock('../offline-sync-adapter', () => ({ drainMutationQueue: async () => {} }));
vi.mock('../outbox-store', () => ({ notifyOutboxChanged: vi.fn() }));
vi.mock('../local-write-telemetry', () => ({ localWriteRetryOptions: () => ({}) }));

import { ENDED_WORKOUTS_STORAGE_KEY } from '../../lib/ended-workout-store';
import { setPreference } from '../../lib/preference-store';
import { WORKOUT_RUN_STORAGE_KEY, type WorkoutRunRecord } from '../../lib/workout-run-store';
import { hasOfflineWriteLocalProof } from '../offline-write-local-proof';
import { enqueueEndedSessionWorkout } from '../session-workout-outbox';

let db: TestSqliteDb;
beforeEach(async () => {
  preferences.clear();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
});
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe('Climb later proof after finalization', () => {
  const target = { boardType: 'kilter', climbUuid: 'climb' };
  const proof = (operation: 'create' | 'delete' | 'update') =>
    hasOfflineWriteLocalProof(db, { tableName: 'user_climb_later', deliveryId: 'id', operation, target }, 'owner');

  it('follows the owned row, on its own board, once no tap is waiting', async () => {
    const insert = `INSERT INTO user_climb_later (board_type, climb_uuid, saved_at, user_id) VALUES (?, 'climb', 'then', 'owner')`;
    await db.runAsync(insert, ['tension']);
    expect(await proof('create')).toBe(false);
    expect(await proof('delete')).toBe(true);
    await db.runAsync(insert, ['kilter']);
    expect(await proof('create')).toBe(true);
    expect(await proof('delete')).toBe(false);
    expect(await proof('update')).toBe(false);
    await enqueue(db, 'user_climb_later', 'delete', target, 'newer-tap');
    expect(await proof('create')).toBe(false);
  });
});

describe('favorite proof after finalization', () => {
  const target = { boardName: 'kilter', climbUuid: 'climb', angle: 40 };
  const proof = (operation: 'create' | 'delete' | 'update') =>
    hasOfflineWriteLocalProof(db, { tableName: 'user_favorites', deliveryId: 'id', operation, target }, 'owner');

  it('accepts the owned heart across legacy board and angle variants of the same climb', async () => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id) VALUES ('kilter','other',40,'owner')",
    );
    expect(await proof('create')).toBe(false);
    expect(await proof('delete')).toBe(true);
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id) VALUES ('legacy','climb',25,'owner')",
    );
    expect(await proof('create')).toBe(true);
    expect(await proof('delete')).toBe(false);
    expect(await proof('update')).toBe(false);
  });

  it.each([null, 'other'])('does not infer absence or ownership from an ambiguous row (%s)', async (owner) => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id) VALUES ('kilter','climb',40,?)",
      [owner],
    );
    expect(await proof('create')).toBe(false);
    expect(await proof('delete')).toBe(false);
  });

  it('defers proof while another intent for the climb is still in the outbox', async () => {
    await enqueue(db, 'user_favorites', 'delete', { ...target, angle: 25 }, 'newer');
    expect(await proof('delete')).toBe(false);
  });
});

describe('ended workout proof after finalization', () => {
  const sessionId = '6f1c2a8e-3b4d-4c5e-9f60-7a8b9c0d1e2f';
  const record: WorkoutRunRecord = {
    sessionId,
    revision: 42,
    log: [{ queueItemUuid: 'q1', tickUuid: 'private-tick', status: 'send', climbedAt: '2026-01-02T00:00:00Z' }],
    run: { stages: [{ id: 'main', kind: 'volume', itemUuids: ['q1'] }] },
    climbs: { q1: { climbUuid: 'private-climb', angle: 40 } },
  };
  const recap = { ...record, userId: 'owner', endedAtMs: Date.UTC(2026, 0, 2) };

  async function finalize(source = record) {
    expect(await enqueueEndedSessionWorkout(source, { queryClient: {} as QueryClient, ownerUserId: 'owner' })).toBe(
      'queued',
    );
    const [mutation] = await peekPending(db);
    expect(JSON.parse(mutation!.payload)).toMatchObject({ sessionId, revision: 86400 });
    expect(mutation!.payload).not.toContain('endedWorkoutDigest');
    await db.runAsync('DELETE FROM pending_mutations WHERE id = ?', [mutation!.id]);
    const [candidate] = await readOfflineWriteReconciliationCandidates(db);
    return candidate!;
  }

  it('recognizes the committed source recap without changing its revision or exporting its proof', async () => {
    const candidate = await finalize();
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [recap] });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(true);
    expect(candidate.target.endedWorkoutDigest).toMatch(/^[a-f0-9]{64}$/);
    const uploaded = JSON.stringify(await readOfflineWriteObservations(db));
    expect(uploaded).not.toContain(sessionId);
    expect(uploaded).not.toContain(candidate.target.endedWorkoutDigest);
    expect(uploaded).not.toContain('private-climb');
  });

  it('rejects stale or ambiguous recaps even with a newer live slot', async () => {
    const candidate = await finalize();
    await setPreference(WORKOUT_RUN_STORAGE_KEY, { ...record, revision: 86401 });
    for (const records of [
      [{ ...recap, userId: 'other' }],
      [{ ...recap, userId: null }],
      [{ ...recap, revision: 41 }],
      [{ ...recap, log: [] }],
      [{ ...recap, climbs: { q1: { climbUuid: 'private-climb', angle: 25 } } }],
      [{ ...recap, endedAtMs: undefined }],
      [recap, recap],
    ]) {
      await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records });
      expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    }
  });

  it('queues even when the device cannot measure a recap and keeps proof unknown', async () => {
    vi.spyOn(Crypto, 'digestStringAsync').mockRejectedValueOnce(new Error('digest unavailable'));
    const candidate = await finalize();
    expect(candidate.target.endedWorkoutDigest).toBeNull();
    await setPreference(WORKOUT_RUN_STORAGE_KEY, { ...record, revision: 86401 });
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [recap] });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
  });

  it('distinguishes a run never numbered from a corrupted revision', async () => {
    const candidate = await finalize({ ...record, revision: undefined });
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [{ ...recap, revision: 'corrupt' }] });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [{ ...recap, revision: undefined }] });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(true);
  });

  it.each(['live', 'legacy'])('requires a readable plan in the %s slot even at the right revision', async (slot) => {
    const candidate = {
      tableName: 'session_workouts',
      operation: 'create' as const,
      deliveryId: slot,
      target: { sessionId, revision: 42 },
    };
    for (const run of [{ stages: [] }, { stages: [{ id: 'future', kind: 'future', itemUuids: ['q1'] }] }]) {
      if (slot === 'live') {
        await setPreference(WORKOUT_RUN_STORAGE_KEY, { ...record, run });
      } else {
        await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [{ ...recap, run }] });
      }
      expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    }
  });

  it('checks the original live slot and ignores explicit foreign ownership', async () => {
    const candidate = {
      tableName: 'session_workouts',
      operation: 'create' as const,
      deliveryId: 'live',
      target: { sessionId, revision: 42 },
    };
    await setPreference(WORKOUT_RUN_STORAGE_KEY, { ...record, userId: 'other' });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    await setPreference(WORKOUT_RUN_STORAGE_KEY, record);
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(true);
  });

  it('does not turn a malformed legacy envelope into proof of an owned workout', async () => {
    const candidate = {
      tableName: 'session_workouts',
      operation: 'create' as const,
      deliveryId: 'legacy',
      target: { sessionId, revision: 42 },
    };
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { ...recap, userId: 'other' });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(false);
    await setPreference(ENDED_WORKOUTS_STORAGE_KEY, { records: [recap] });
    expect(await hasOfflineWriteLocalProof(db, candidate, 'owner')).toBe(true);
  });
});
