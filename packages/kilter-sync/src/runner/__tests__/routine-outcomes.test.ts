import { afterEach, describe, expect, it, vi } from 'vitest';
import { KilterApiError } from '../../api/errors';
import { SyncRunner } from '../sync-runner';
import type { KilterCredentialRecord, RunnerDb } from '../types';

const { sync } = vi.hoisted(() => ({ sync: vi.fn() }));
vi.mock('../../api/stored-token', () => ({ getStoredKilterAccessToken: async () => 'access' }));
vi.mock('../../sync/user-sync', () => ({ syncKilterUserData: sync }));

const account: KilterCredentialRecord = {
  boardType: 'kilter',
  userId: 'test-user',
  encryptedRefreshToken: 'encrypted',
  syncStatus: 'active',
  syncError: null,
  lastSyncAt: new Date(),
  consecutiveFailures: 0,
};

describe('Kilter routine outcome recording', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    sync.mockReset();
  });

  it.each([
    { failure: null, expected: 'succeeded' },
    { failure: new KilterApiError('timeout', 'timeout'), expected: 'failed' },
    { failure: new KilterApiError('invalid_client', 'provider configuration'), expected: 'failed' },
    { failure: new Error('unexpected database error'), expected: 'failed' },
    { failure: new KilterApiError('invalid_grant', 'expired login'), expected: null },
    { failure: new KilterApiError('rate_limited', 'provider hold', 429, 60_000), expected: null },
  ])('records $expected in the credential transaction for $failure', async ({ failure, expected }) => {
    vi.stubEnv('KILTER_OAUTH_CLIENT_ID', 'test-client');
    if (failure) {
      sync.mockRejectedValueOnce(failure);
    } else {
      sync.mockResolvedValueOnce({ skippedForeignCircuits: 0 });
    }
    const writes: string[] = [];
    const transaction = {
      update: () => ({ set: () => ({ where: async () => writes.push('credential') }) }),
    } as unknown as RunnerDb;
    const db = {} as RunnerDb;
    const runner = new SyncRunner({ db, onLog: () => {}, onError: () => {} });
    await runner.runCycleForCredential(db, account, {
      transaction: async (callback) => {
        const result = await callback(transaction);
        writes.push('commit');
        return result;
      },
      skipCatalogSync: true,
      recordRoutineOutcome: async (database, outcome) => {
        expect(database).toBe(transaction);
        writes.push(outcome);
      },
    });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(writes).toEqual(expected ? ['credential', expected, 'commit'] : ['credential', 'commit']);
  });
});
