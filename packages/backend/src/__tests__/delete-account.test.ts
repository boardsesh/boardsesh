/**
 * Tests for deleteAccount mutation and deleteAccountInfo query.
 *
 * Verifies that:
 * - Authentication is required for both operations
 * - Draft climbs are deleted
 * - Published climbs are preserved (userId set to null via DB cascade)
 * - removeSetterName flag controls setter name removal
 * - The user row is deleted
 * - Transaction rolls back on failure
 * - Input validation rejects invalid types
 */

import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  authEmailProjection,
  authEmailReservationMembers,
  authEmailReservations,
  boardClimbs,
  hostedBetaVideos,
  logbookChanges,
  users,
} from '@boardsesh/db/schema';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { userMutations } from '../graphql/resolvers/users/mutations';
import { userQueries } from '../graphql/resolvers/users/queries';
import { logger } from '../utils/logger';

// Hoist mock variables so they're available before module evaluation
const { mockDb, txCalls } = vi.hoisted(() => {
  const txCalls: Array<{ method: string; args: unknown[]; table?: unknown }> = [];

  const mockDb = {
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 0 }]),
      }),
    }),
    transaction: vi.fn(),
  };

  return { mockDb, txCalls };
});

vi.mock('../db/client', () => ({
  db: mockDb,
}));
// These existing tests isolate draft cleanup; the real spray/FK contract is in
// delete-account-spray-walls.test.ts against rolled-back synthetic rows.
vi.mock('../graphql/resolvers/users/delete-account-spray-walls', () => ({
  deleteAccountSprayWalls: vi.fn(async () => ({ wallIds: [], previewBoardIds: [] })),
}));
// Withdrawal and its durable FK behavior are exercised against real PostgreSQL.
vi.mock('../graphql/resolvers/users/delete-account-privacy', () => ({
  withdrawDeletedAccountContent: vi.fn(async () => undefined),
  retryAccountDeletion: (transaction: () => Promise<unknown>) => transaction(),
}));
vi.mock('../graphql/resolvers/users/delete-account-boards', () => ({
  deleteAccountBoards: vi.fn(async () => []),
}));
// The partner app locks and their order against consent, refresh and
// Disconnect are exercised against real PostgreSQL in partner-launch-suite.test.ts.
// Here only their place in the sequence is checked: before the users delete.
vi.mock('../auth/partner/locks', () => ({
  PARTNER_APP_LOCK_BUSY: 'partner_app_lock_busy',
  lockOwnedAppsForDeletion: vi.fn(async (_tx: unknown, userId: string) => {
    txCalls.push({ method: 'lockOwnedAppsForDeletion', args: [userId] });
  }),
}));

function makeAuthCtx(userId = 'user-1'): ConnectionContext {
  return {
    connectionId: `http-${userId}`,
    sessionId: undefined,
    userId,
    isAuthenticated: true,
  };
}

function makeAnonCtx(): ConnectionContext {
  return {
    connectionId: 'http-anon',
    sessionId: undefined,
    userId: undefined,
    isAuthenticated: false,
  };
}

/**
 * Set up the transaction mock so it records all calls on the tx object.
 * Returns the txCalls array for assertions.
 *
 * `draftClimbs` seeds what the initial `tx.select(...).from(boardClimbs)...`
 * lookup returns — the (uuid, boardType) pairs deleteAccount uses to clean up
 * dependent rows before deleting the drafts themselves. Defaults to none, so
 * existing tests that don't care about this keep their original call counts.
 */
function setupTransactionMock(options?: {
  failOnUserDelete?: boolean;
  draftClimbs?: Array<{ uuid: string; boardType: string }>;
  manifestRows?: unknown[];
  isolationRows?: readonly unknown[];
}) {
  txCalls.length = 0;

  mockDb.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<void>) => {
    const tx = {
      execute: vi.fn().mockImplementation((statement: SQL) => {
        txCalls.push({ method: 'execute', args: [statement] });
        if (new PgDialect().sqlToQuery(statement).sql === 'SHOW transaction_isolation') {
          return Promise.resolve(options?.isolationRows ?? [{ transaction_isolation: 'read committed' }]);
        }
        return Promise.resolve([{ present: false }]);
      }),
      select: vi.fn().mockImplementation((columns: unknown) => {
        const call = { method: 'select', columns, args: [] as unknown[], table: undefined as unknown };
        return {
          from: vi.fn().mockImplementation((table: unknown) => ({
            where: vi.fn().mockImplementation((...args: unknown[]) => {
              call.args = args;
              call.table = table;
              txCalls.push(call);
              return Promise.resolve(
                table === authEmailProjection ? (options?.manifestRows ?? []) : (options?.draftClimbs ?? []),
              );
            }),
          })),
        };
      }),
      delete: vi.fn().mockImplementation((table: unknown) => {
        const call = { method: 'delete', table, args: [] as unknown[] };
        return {
          where: vi.fn().mockImplementation((...args: unknown[]) => {
            call.args = args;
            txCalls.push(call);
            // Fail on the second delete (user row) if requested
            if (options?.failOnUserDelete && txCalls.filter((c) => c.method === 'delete').length === 2) {
              return Promise.reject(new Error('DB error'));
            }
            // The beta delete returns its rows; none are user-posted here.
            return Object.assign(Promise.resolve(undefined), { returning: vi.fn(async () => []) });
          }),
        };
      }),
      update: vi.fn().mockImplementation((table: unknown) => {
        const call = { method: 'update', table, args: [] as unknown[], setArgs: null as unknown };
        return {
          set: vi.fn().mockImplementation((setData: unknown) => {
            call.setArgs = setData;
            return {
              where: vi.fn().mockImplementation((...args: unknown[]) => {
                call.args = args;
                txCalls.push(call);
                return Promise.resolve(undefined);
              }),
            };
          }),
        };
      }),
    };
    await callback(tx);
  });

  return txCalls;
}

describe('deleteAccount mutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txCalls.length = 0;
    setupTransactionMock();
  });

  it('should reject unauthenticated requests', async () => {
    await expect(
      userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAnonCtx()),
    ).rejects.toThrow();
  });

  it('should validate input and reject non-boolean removeSetterName', async () => {
    await expect(
      userMutations.deleteAccount({}, { input: { removeSetterName: 'yes' as unknown as boolean } }, makeAuthCtx()),
    ).rejects.toThrow();
  });

  it('should delete draft climbs and user row when removeSetterName is false', async () => {
    const result = await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx('user-1'));

    expect(result).toBe(true);
    // Exactly 3 operations: delete drafts, delete user, then purge the change
    // rows the user delete's cascade wrote. The purge has to come last.
    const deleteCalls = txCalls.filter((c) => c.method === 'delete');
    expect(deleteCalls).toHaveLength(3);
    const deletedTables = deleteCalls.map((call) => (call as unknown as { table: unknown }).table);
    expect(deletedTables[1]).toBe(users);
    expect(deletedTables[2]).toBe(logbookChanges);
    // The developer's partner apps are locked before the users delete cascades into them.
    const lockIndex = txCalls.findIndex((call) => call.method === 'lockOwnedAppsForDeletion');
    expect(txCalls[lockIndex]?.args).toEqual(['user-1']);
    expect(lockIndex).toBeLessThan(txCalls.indexOf(deleteCalls[1]));
    // No update calls
    const updateCalls = txCalls.filter((c) => c.method === 'update');
    expect(updateCalls).toHaveLength(0);
  });

  it('should call update to nullify setter name when removeSetterName is true', async () => {
    await userMutations.deleteAccount({}, { input: { removeSetterName: true } }, makeAuthCtx());

    const updateCalls = txCalls.filter((c) => c.method === 'update');
    expect(updateCalls).toHaveLength(1);
    expect((updateCalls[0] as unknown as { setArgs: unknown }).setArgs).toEqual({ setterUsername: null });
  });

  it('should not call update when removeSetterName is false', async () => {
    await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx());

    const updateCalls = txCalls.filter((c) => c.method === 'update');
    expect(updateCalls).toHaveLength(0);
  });

  it('should return true on success', async () => {
    const result = await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx());

    expect(result).toBe(true);
  });

  it.each(['current-store', 'better-auth'])(
    'refuses legacy deletion when an enforced %s projection exists, before content changes',
    async (writerAuthority) => {
      setupTransactionMock({ manifestRows: [{ phase: 'enforced', writerAuthority }] });
      const logged = vi.spyOn(logger, 'error').mockImplementation(() => logger);

      // The climber sees the generic reply; the internal code goes to the server log only.
      await expect(
        userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx()),
      ).rejects.toMatchObject({
        message: 'Account deletion is temporarily unavailable.',
        extensions: { code: 'SERVICE_UNAVAILABLE' },
      });
      expect(logged).toHaveBeenCalledWith('[deleteAccount] Legacy account deletion refused', {
        failureCode: 'STALE_AUTHORITY',
      });
      expect(txCalls.some((call) => call.method === 'delete' || call.method === 'update')).toBe(false);
      logged.mockRestore();
    },
  );

  it('deletes with a prepared projection, then releases its projected addresses after the users delete', async () => {
    // Between `auth-authority prepare` and `activate` (#7591).
    setupTransactionMock({ manifestRows: [{ phase: 'prepared', writerAuthority: 'current-store' }] });

    expect(await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx())).toBe(true);
    const userDelete = txCalls.findIndex((call) => call.method === 'delete' && call.table === users);
    const membershipRead = txCalls.findIndex(
      (call) => call.method === 'select' && call.table === authEmailReservationMembers,
    );
    expect(userDelete).toBeGreaterThan(-1);
    expect(membershipRead).toBeGreaterThan(userDelete);
  });

  it('reads no projection rows when no projection exists', async () => {
    expect(await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx())).toBe(true);
    expect(
      txCalls.some((call) => call.table === authEmailReservationMembers || call.table === authEmailReservations),
    ).toBe(false);
  });

  it.each([
    ['missing', []],
    ['unsupported', [{ transaction_isolation: 'repeatable read' }]],
  ] as const)('refuses %s isolation evidence before content changes', async (_kind, isolationRows) => {
    setupTransactionMock({ isolationRows });
    const logged = vi.spyOn(logger, 'error').mockImplementation(() => logger);

    await expect(
      userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx()),
    ).rejects.toMatchObject({
      message: 'Account deletion is temporarily unavailable.',
      extensions: { code: 'SERVICE_UNAVAILABLE' },
    });
    expect(logged).toHaveBeenCalledWith('[deleteAccount] Legacy account deletion refused', {
      failureCode: 'UNSUPPORTED_ISOLATION',
    });
    expect(txCalls.some((call) => call.method !== 'execute')).toBe(false);
    logged.mockRestore();
  });

  it('should propagate transaction errors (rollback)', async () => {
    setupTransactionMock({ failOnUserDelete: true });

    await expect(
      userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx()),
    ).rejects.toThrow('DB error');
  });

  it('locks and checks the favorites archive before deleting the user', async () => {
    await userMutations.deleteAccount({}, { input: { removeSetterName: true } }, makeAuthCtx());

    // Isolation verification and the authority gate/manifest read precede
    // the relation lock and fresh optional-archive check.
    expect(txCalls.map((call) => call.method)).toEqual([
      'execute',
      'execute',
      'execute',
      'select',
      'execute',
      'execute',
      'select',
      'delete',
      'update',
      'lockOwnedAppsForDeletion',
      'delete',
      'delete',
    ]);
  });

  it('cleans up board_climb_stats/history/beta_links for a draft climb before deleting the drafts', async () => {
    setupTransactionMock({ draftClimbs: [{ uuid: 'draft-1', boardType: 'kilter' }] });

    await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx());

    // Delete stats, history and beta links, then detach hosted videos before deleting the drafts.
    expect(txCalls.map((call) => call.method)).toEqual([
      'execute',
      'execute',
      'execute',
      'select',
      'execute',
      'execute',
      'select',
      'delete',
      'delete',
      'delete',
      'update',
      'delete',
      'lockOwnedAppsForDeletion',
      'delete',
      'delete',
    ]);
    const deleteCalls = txCalls.filter((call) => call.method === 'delete');
    expect(deleteCalls).toHaveLength(6);
    expect(txCalls.find((call) => call.method === 'update')).toMatchObject({
      table: hostedBetaVideos,
      setArgs: { userId: null },
    });
  });

  it('keeps a draft that was public once, or that another climber logged', async () => {
    await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx('user-1'));

    const draftsDelete = txCalls.find(
      (call) => call.method === 'delete' && (call as unknown as { table: unknown }).table === boardClimbs,
    );
    const { sql: text, params } = new PgDialect().sqlToQuery(draftsDelete?.args[0] as SQL);
    // Never published...
    expect(text).toContain('"board_climbs"."published_at" is null');
    // ...and no tick by anybody else (their ticks have no FK and would be orphaned).
    expect(text).toMatch(/NOT EXISTS \(SELECT 1 FROM "boardsesh_ticks".*"boardsesh_ticks"\."user_id" <> \$\d+\)/);
    expect(params).toContain('user-1');
  });

  it('groups dependent-row cleanup by board type when drafts span multiple boards', async () => {
    setupTransactionMock({
      draftClimbs: [
        { uuid: 'draft-1', boardType: 'kilter' },
        { uuid: 'draft-2', boardType: 'tension' },
      ],
    });

    await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx());

    // 3 dependent-row deletes per board type (2 boards) + drafts + user + logbook change rows.
    const deleteCalls = txCalls.filter((call) => call.method === 'delete');
    expect(deleteCalls).toHaveLength(2 * 3 + 3);
    expect(txCalls.filter((call) => call.table === hostedBetaVideos)).toHaveLength(2);
  });

  it('skips dependent-row cleanup when the user has no draft climbs', async () => {
    setupTransactionMock({ draftClimbs: [] });

    await userMutations.deleteAccount({}, { input: { removeSetterName: false } }, makeAuthCtx());

    // Only the (empty) drafts delete, the user delete and the logbook purge.
    const deleteCalls = txCalls.filter((call) => call.method === 'delete');
    expect(deleteCalls).toHaveLength(3);
    expect(txCalls.filter((call) => call.table === hostedBetaVideos)).toHaveLength(0);
  });
});

describe('deleteAccountInfo query', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should reject unauthenticated requests', async () => {
    await expect(userQueries.deleteAccountInfo({}, {}, makeAnonCtx())).rejects.toThrow();
  });

  it('should return published climb count', async () => {
    mockDb.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 5 }]),
      }),
    });

    const result = await userQueries.deleteAccountInfo({}, {}, makeAuthCtx());

    expect(result).toEqual({ publishedClimbCount: 5 });
  });

  it('should return 0 when user has no published climbs', async () => {
    mockDb.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 0 }]),
      }),
    });

    const result = await userQueries.deleteAccountInfo({}, {}, makeAuthCtx());

    expect(result).toEqual({ publishedClimbCount: 0 });
  });

  it('should return 0 when query returns empty result', async () => {
    mockDb.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const result = await userQueries.deleteAccountInfo({}, {}, makeAuthCtx());

    expect(result).toEqual({ publishedClimbCount: 0 });
  });
});
