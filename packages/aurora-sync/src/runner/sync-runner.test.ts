import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import {
  AMBIGUOUS_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR,
  FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR,
  FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR,
} from '@boardsesh/shared-schema/sync-error-codes';
import { SHARED_SYNC_COOLDOWN_CURSOR, StaleLinkGenerationError } from '@boardsesh/db/queries';
import { AuroraRequestError } from '../api/errors';
import {
  CredentialSyncError,
  formatSyncHealthSummary,
  sharedSyncCooldownAfterError,
  syncableAuroraCredentialsFilter,
  SyncRunner,
  type SyncHealthSnapshot,
} from './sync-runner';
import type { AuroraBoardName } from '../api/types';
import type { AuroraLocationBoardName } from '../sync/locations-sync';
import type { SyncUserDataOptions } from '../sync/user-sync';
import type { CredentialRecord, SyncErrorContext } from './types';

type SyncRunnerPrivates = {
  updateCredentialStatus: (
    userId: string,
    boardType: string,
    status: string,
    error?: string | null,
    lastSyncAt?: Date,
    credentialFailureUpdate?: {
      credentialFailureCount?: number;
      lastCredentialFailureAt?: Date | null;
    },
  ) => Promise<void>;
  updateStoredToken: (userId: string, boardType: string, token: string) => Promise<void>;
  syncSingleCredential: (cred: CredentialRecord) => Promise<void>;
  maybeRunSharedSync: (boardType: AuroraBoardName, token: string, userId: string) => Promise<void>;
  crawlGymWallSlice: (
    board: AuroraLocationBoardName,
    token: string,
    options?: { transaction?: unknown; signal?: AbortSignal },
  ) => Promise<void>;
  getActiveCredentials: () => Promise<CredentialRecord[]>;
  getNextCredentialToSync: () => Promise<CredentialRecord | null>;
  recordSyncFailure: (cred: CredentialRecord, errorMsg: string) => Promise<void>;
  recordInvalidCredentialFailure: (
    cred: CredentialRecord,
    errorMessage: string,
  ) => Promise<{ storedErrorMessage: string; status: string; quarantined: boolean }>;
  getSyncHealthSnapshot: () => Promise<SyncHealthSnapshot>;
};

const {
  mockDecrypt,
  mockEncrypt,
  mockSignIn,
  mockSyncUserData,
  mockGetCircuitPlaylistOwnershipConflictState,
  mockGetLogbookOwnershipConflictState,
  mockSyncSharedData,
  mockSyncAuroraBoardLocations,
  mockCrawlGymWalls,
  mockFindGymsDueForWallCrawl,
  mockClaimSharedSyncSlot,
  mockDeferCredentialSyncAttempt,
  mockStampSharedSyncFinished,
  mockReadSharedSyncCursor,
  mockFindSharedSyncDonorCredential,
  mockClaimNextCredentialForSync,
} = vi.hoisted(() => ({
  mockDecrypt: vi.fn(),
  mockEncrypt: vi.fn(),
  mockSignIn: vi.fn(),
  mockSyncUserData: vi.fn(),
  mockGetCircuitPlaylistOwnershipConflictState: vi.fn(),
  // Defaults to "no conflict" for every describe that runs a real cycle.
  mockGetLogbookOwnershipConflictState: vi.fn(async () => false),
  mockSyncSharedData: vi.fn(),
  mockSyncAuroraBoardLocations: vi.fn(),
  mockCrawlGymWalls: vi.fn(),
  mockFindGymsDueForWallCrawl: vi.fn(),
  mockClaimSharedSyncSlot: vi.fn(),
  mockDeferCredentialSyncAttempt: vi.fn(),
  mockStampSharedSyncFinished: vi.fn(),
  mockReadSharedSyncCursor: vi.fn(),
  mockFindSharedSyncDonorCredential: vi.fn(),
  mockClaimNextCredentialForSync: vi.fn(),
}));

// The cooldown now lives in board_shared_syncs behind a compare-and-set instead
// of an in-memory Map, so these runner-level tests assert the runner DELEGATES
// correctly: claims before running, honours a refusal, and re-stamps whether
// the run succeeded or failed. The CAS semantics themselves — one winner under
// genuine concurrency, restart survival, cooldown expiry — are covered against
// real Postgres in packages/backend/src/__tests__/shared-sync-cooldown-cas.test.ts.
vi.mock('@boardsesh/db/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/db/queries')>();
  return {
    ...actual,
    claimSharedSyncSlot: mockClaimSharedSyncSlot,
    deferCredentialSyncAttempt: mockDeferCredentialSyncAttempt,
    stampSharedSyncFinished: mockStampSharedSyncFinished,
    readSharedSyncCursor: mockReadSharedSyncCursor,
    findGymsDueForWallCrawl: mockFindGymsDueForWallCrawl,
    findSharedSyncDonorCredential: mockFindSharedSyncDonorCredential,
    claimNextCredentialForSync: mockClaimNextCredentialForSync,
  };
});

vi.mock('@boardsesh/crypto', () => ({
  decrypt: mockDecrypt,
  encrypt: mockEncrypt,
}));

vi.mock('../sync/user-sync', () => ({
  syncUserData: mockSyncUserData,
  getCircuitPlaylistOwnershipConflictState: mockGetCircuitPlaylistOwnershipConflictState,
  getLogbookOwnershipConflictState: mockGetLogbookOwnershipConflictState,
}));

vi.mock('../sync/shared-sync', () => ({
  syncSharedData: mockSyncSharedData,
}));

vi.mock('../sync/locations-sync', () => ({
  AURORA_LOCATION_BOARDS: ['tension', 'decoy', 'touchstone', 'grasshopper', 'soill'],
  GYM_WALL_CRAWL_SLICE: 25,
  syncAuroraBoardLocations: mockSyncAuroraBoardLocations,
  syncAllAuroraBoardLocations: vi.fn(),
  crawlGymWallsForSourceKeys: mockCrawlGymWalls,
}));

vi.mock('../sync/gym-wall-fetcher', () => ({
  createAuroraGymUserFetcher: vi.fn(),
  createAuroraGymUserFetcherForToken: vi.fn(() => vi.fn()),
}));

vi.mock('../api/aurora-client', () => ({
  AuroraClimbingClient: class MockAuroraClimbingClient {
    signIn = mockSignIn;
  },
}));

function refusalRunner(current: CredentialRecord, onLog?: (message: string) => void) {
  const lock = vi.fn(() => ({ limit: () => Promise.resolve([{ id: 1n, ...current }]) }));
  const write = vi.fn(() => ({ where: () => Promise.resolve() }));
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: lock }) }) }),
    update: () => ({ set: write }),
  };
  const runner = new SyncRunner({ transaction: (callback) => callback(tx as never), onLog });
  return { runner, lock, write };
}

describe('SyncRunner login failure handling', () => {
  beforeEach(() => {
    mockDecrypt.mockReset();
    mockEncrypt.mockReset();
    mockSignIn.mockReset();
    mockSyncUserData.mockReset();
    mockGetCircuitPlaylistOwnershipConflictState.mockReset();

    mockDecrypt.mockImplementation((value: string) => `decrypted-${value}`);
    mockEncrypt.mockReturnValue('encrypted-token');
    mockSyncUserData.mockResolvedValue({});
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('none');
    mockGetLogbookOwnershipConflictState.mockResolvedValue(false);
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  it('keeps credential state unchanged for transient Aurora login failures', async () => {
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);

    mockSignIn.mockRejectedValue(
      new AuroraRequestError({
        code: 'http',
        message: 'Aurora HTTP 503 Service Unavailable',
        status: 503,
        statusText: 'Service Unavailable',
        url: 'https://decoyboardapp.com/sessions',
      }),
    );

    await expect(runnerPrivates.syncSingleCredential(createCredential())).rejects.toThrow(
      'Aurora HTTP 503 Service Unavailable',
    );

    expect(updateCredentialStatus).not.toHaveBeenCalled();
  });

  it.each(['spray', 'woods', 'moonboard'])('skips a "%s" credential row without ever signing in', async (boardType) => {
    // `aurora_credentials.board_type` is plain text and the GraphQL edge that
    // writes it accepted every BoardName until #5453, so a row naming a board
    // with no HOST_BASES entry can already exist. Unguarded, the client would
    // build `undefined.com` — a real registered host — and POST this user's
    // decrypted password to it on every scheduled cycle.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);

    await expect(runnerPrivates.syncSingleCredential(createCredential({ boardType }))).rejects.toThrow(
      /is not an Aurora board/,
    );

    // The whole point: no sign-in, so no host resolution and no request.
    expect(mockSignIn).not.toHaveBeenCalled();
    // And it never decrypts the password it would have sent.
    expect(mockDecrypt).not.toHaveBeenCalled();
    expect(updateCredentialStatus).toHaveBeenCalledWith(
      'user-123',
      boardType,
      'expired',
      expect.stringMatching(/is not an Aurora board/),
    );
  });

  it('quarantines the bad row so the run continues instead of retrying forever', async () => {
    // Skip-and-log, not crash: both callers catch CredentialSyncError, record the
    // failure and move to the next credential. Quarantined because the row can
    // never succeed — the board type is wrong, not the password.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    const updateStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);

    const error = await runnerPrivates
      .syncSingleCredential(createCredential({ boardType: 'spray' }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CredentialSyncError);
    // 'expired' is the only status syncableCredentialsFilter leaves out of the
    // pool; 'error' would be re-claimed every backoff interval, forever.
    expect((error as CredentialSyncError).syncStatus).toBe('expired');
    expect((error as CredentialSyncError).quarantined).toBe(true);
    expect(updateStatus).toHaveBeenCalledWith(
      expect.any(String),
      'spray',
      'expired',
      expect.stringContaining('not an Aurora board'),
    );
  });

  it('still signs in for a real Aurora board', async () => {
    // Guards the guard: a check that rejected everything would pass the cases
    // above for the wrong reason.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);
    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });

    await runnerPrivates.syncSingleCredential(createCredential({ boardType: 'decoy' }));

    expect(mockSignIn).toHaveBeenCalled();
  });

  it('marks the first invalid credential failure as an error', async () => {
    const { runner, lock, write } = refusalRunner(createCredential());
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    mockSignIn.mockRejectedValue(
      new AuroraRequestError({
        code: 'invalid_credentials',
        message: 'Invalid username or password',
        status: 422,
        statusText: 'Unprocessable Entity',
        url: 'https://decoyboardapp.com/sessions',
      }),
    );

    await expect(runnerPrivates.syncSingleCredential(createCredential())).rejects.toThrow(
      'Login failed: Invalid username or password',
    );

    expect(lock).toHaveBeenCalledWith('update');
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        syncStatus: 'error',
        syncError: 'Login failed: Invalid username or password',
        credentialFailureCount: 1,
        lastCredentialFailureAt: expect.any(Date),
      }),
    );
  });

  it('counts a live refusal committed after the routine snapshot and expires at two', async () => {
    const { runner, lock, write } = refusalRunner(createCredential({ credentialFailureCount: 1 }));
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    mockSignIn.mockRejectedValue(
      new AuroraRequestError({
        code: 'invalid_credentials',
        message: 'Invalid username or password',
        status: 422,
        statusText: 'Unprocessable Entity',
        url: 'https://decoyboardapp.com/sessions',
      }),
    );

    await expect(runnerPrivates.syncSingleCredential(createCredential({ credentialFailureCount: 0 }))).rejects.toThrow(
      'Login failed: Invalid username or password (expired after 2 failed credential attempts; reconnect to resume sync)',
    );

    expect(lock).toHaveBeenCalledWith('update');
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({
        syncStatus: 'expired',
        syncError:
          'Login failed: Invalid username or password (expired after 2 failed credential attempts; reconnect to resume sync)',
        credentialFailureCount: 2,
        lastCredentialFailureAt: expect.any(Date),
      }),
    );
  });

  it('discards a refused login after a live refresh without recording a failure on the new token', async () => {
    const snapshot = createCredential({ auroraToken: 'previous', credentialFailureCount: 1 });
    const current = { ...snapshot };
    const { runner, lock, write } = refusalRunner(current);
    const recordSyncFailure = vi.spyOn(runner as unknown as SyncRunnerPrivates, 'recordSyncFailure');
    mockSignIn.mockImplementationOnce(() => {
      current.auroraToken = 'replacement';
      current.credentialFailureCount = 0;
      throw new AuroraRequestError({ code: 'invalid_credentials', message: 'Refused login', status: 422 });
    });
    await expect(runner.syncCredential(snapshot)).rejects.toBeInstanceOf(StaleLinkGenerationError);
    expect(lock).toHaveBeenCalledWith('update');
    expect(write).not.toHaveBeenCalled();
    expect(recordSyncFailure).not.toHaveBeenCalled();
  });

  it('clears credential failure counters after a successful login', async () => {
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    const updateStoredToken = vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });

    await runnerPrivates.syncSingleCredential(
      createCredential({
        credentialFailureCount: 1,
        lastCredentialFailureAt: new Date('2026-06-16T00:00:00.000Z'),
      }),
    );

    expect(updateStoredToken).toHaveBeenCalledWith('user-123', 'decoy', 'fresh-token');
    // Success now also advances the attempt clock and clears the general
    // backoff counter + observability error.
    // It also ends any provider Retry-After hold.
    expect(updateCredentialStatus).toHaveBeenCalledWith('user-123', 'decoy', 'active', null, expect.any(Date), {
      credentialFailureCount: 0,
      lastCredentialFailureAt: null,
      lastSyncAttemptAt: expect.any(Date),
      consecutiveFailures: 0,
      lastSyncError: null,
      providerRetryAfterUntil: null,
    });
  });

  it('routes non-fatal circuit write diagnostics through the configured onError callback', async () => {
    const observedErrors: Array<{ error: Error; context: SyncErrorContext }> = [];
    const runner = new SyncRunner({
      onError: (error, context) => observedErrors.push({ error, context }),
    });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);
    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockSyncUserData.mockImplementation(
      async (
        _client: unknown,
        _boardType: unknown,
        _token: unknown,
        _auroraUserId: unknown,
        _userId: unknown,
        options: SyncUserDataOptions,
      ) => {
        expect(options.logError).toEqual(expect.any(Function));
        options.logError?.(
          JSON.stringify({
            level: 'error',
            event: 'aurora_circuit_playlist_malformed_payload',
            boardType: 'decoy',
            rejectedCount: 1,
          }),
        );
        return {};
      },
    );

    await runnerPrivates.syncSingleCredential(createCredential({ syncStatus: 'active', consecutiveFailures: 3 }));

    expect(observedErrors).toHaveLength(1);
    expect(JSON.parse(observedErrors[0]?.error.message ?? 'null')).toEqual({
      level: 'error',
      event: 'aurora_circuit_playlist_malformed_payload',
      boardType: 'decoy',
      rejectedCount: 1,
    });
    expect(observedErrors[0]?.context).toEqual({
      userId: 'user-123',
      board: 'decoy',
      boardType: 'decoy',
      syncStatus: 'active',
      consecutiveFailures: 3,
      quarantined: false,
    });
  });

  it('surfaces the foreign-owner sync_error code without failing the cycle (#3526)', async () => {
    // Only the circuits were refused — the Aurora account is linked to another
    // Boardsesh user who owns the playlists. Everything else synced, so the
    // credential stays 'active' (a failed status would stop the daemon
    // re-picking it) but carries the machine-readable code the board card
    // localises: an empty playlist list with no explanation reads as "I have
    // no circuits".
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('foreign');

    await runnerPrivates.syncSingleCredential(createCredential());

    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    // A code, not a sentence: `es` / `fr` users get their own wording, and a
    // raw English string here is exactly what the board card can't localise.
    expect(syncErrorCode).toBe(FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
  });

  it('persists the ambiguous-owner state when Aurora returns no circuit delta (#3526)', async () => {
    // Aurora's user sync is incremental: once the watermark has advanced, a
    // cycle where nothing changed upstream carries no circuit rows. Deriving
    // the flag from "what did this cycle refuse" would clear the message right
    // back to null and leave the second user with a silent empty list again.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    // No circuits in this delta at all...
    mockSyncUserData.mockResolvedValue({ circuits: { synced: 0 } });
    // ...but the duplicate link is still there in the data.
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('ambiguous');

    await runnerPrivates.syncSingleCredential(createCredential());

    const [, , , syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(syncErrorCode).toBe(AMBIGUOUS_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
  });

  it('still marks the cycle successful when the duplicate-owner check itself fails (#3526)', async () => {
    // Fail-open. By this point every row the cycle wrote is committed and the
    // only thing left is a cosmetic status field, so a failed read here must
    // not drag the whole cycle into the failure path — that would bump
    // consecutive_failures, widen the backoff and leave last_sync_at
    // un-advanced, i.e. record a successful sync as a failure over a message.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockRejectedValue(
      new Error('relation "board_circuits" does not exist'),
    );

    // Must not throw — the cycle succeeded.
    await expect(runnerPrivates.syncSingleCredential(createCredential())).resolves.toBeUndefined();

    const [, , status, errorMessage] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    // No duplicate reported, since we could not determine one.
    expect(errorMessage).toBeNull();
  });

  it('stores the foreign-logbook code over the circuits code when another account owns the sends (#6687)', async () => {
    // The second Boardsesh account on one Aurora login. Its cursor is the
    // first account's, so this cycle received none of that history: the
    // state check is the only thing that knows the logbook is elsewhere.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockSyncUserData.mockResolvedValue({ ascents: { synced: 0 } });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('foreign');
    mockGetLogbookOwnershipConflictState.mockResolvedValue(true);

    await runnerPrivates.syncSingleCredential(createCredential());

    expect(mockGetLogbookOwnershipConflictState).toHaveBeenCalledWith(expect.anything(), 'decoy', 42, 'user-123');
    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(syncErrorCode).toBe(FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR);
  });

  it('falls back to the circuits code, and warns, when the check fails with no stored logbook code (#6687)', async () => {
    // Fail-open like the circuits read: a status-field read must never turn a
    // committed cycle into a recorded failure. It warns, though: a worker
    // routes onLog to debug, so a check that fails every cycle would be silent.
    const warnings: string[] = [];
    const runner = new SyncRunner({ onLog: () => {}, onWarn: (message) => warnings.push(message) });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('foreign');
    mockGetLogbookOwnershipConflictState.mockRejectedValue(
      new Error('permission denied for table user_board_mappings'),
    );

    await expect(runnerPrivates.syncSingleCredential(createCredential())).resolves.toBeUndefined();

    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(syncErrorCode).toBe(FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Foreign-logbook-owner check failed');
    expect(warnings[0]).toContain('permission denied for table user_board_mappings');
  });

  it('keeps a stored foreign-logbook code when the check fails (#6687)', async () => {
    // One transient read error must not wipe a correct warning for a cycle.
    const runner = new SyncRunner({ onLog: () => {}, onWarn: () => {} });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('none');
    mockGetLogbookOwnershipConflictState.mockRejectedValue(new Error('canceling statement due to statement timeout'));

    await expect(
      runnerPrivates.syncSingleCredential(createCredential({ syncError: FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR })),
    ).resolves.toBeUndefined();

    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(syncErrorCode).toBe(FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR);
  });

  it('stores the foreign-logbook code when the other account owns the sends but no circuits (#6687)', async () => {
    // The commonest real shape: account A synced sends and never made a
    // circuit. The logbook check must run whatever the circuits state is.
    const runner = new SyncRunner({ onLog: () => {} });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('none');
    mockGetLogbookOwnershipConflictState.mockResolvedValue(true);

    await runnerPrivates.syncSingleCredential(createCredential());

    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(syncErrorCode).toBe(FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR);
  });

  it('clears a stored foreign-logbook code once the conflict is resolved (#6687)', async () => {
    const runner = new SyncRunner({ onLog: () => {} });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('none');
    mockGetLogbookOwnershipConflictState.mockResolvedValue(false);

    await runnerPrivates.syncSingleCredential(
      createCredential({ syncError: FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR }),
    );

    const [, , status, syncErrorCode] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(syncErrorCode).toBeNull();
  });

  it('leaves sync_error null when circuits synced cleanly', async () => {
    // The negative case for the state check: a healthy account must never see
    // the duplicate-account message.
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'updateStoredToken').mockResolvedValue(undefined);
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'maybeRunSharedSync').mockResolvedValue(undefined);

    mockSignIn.mockResolvedValue({ token: 'fresh-token', user_id: 42 });
    mockSyncUserData.mockResolvedValue({ circuits: { synced: 3 } });
    mockGetCircuitPlaylistOwnershipConflictState.mockResolvedValue('none');

    await runnerPrivates.syncSingleCredential(createCredential());

    const [, , status, errorMessage] = updateCredentialStatus.mock.calls[0];
    expect(status).toBe('active');
    expect(errorMessage).toBeNull();
  });

  it('does not increment credential failure counters for non-auth login errors', async () => {
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    const updateCredentialStatus = vi.spyOn(runnerPrivates, 'updateCredentialStatus').mockResolvedValue(undefined);

    mockSignIn.mockRejectedValue(new Error('Login succeeded but no token returned'));

    await expect(runnerPrivates.syncSingleCredential(createCredential())).rejects.toThrow(
      'Login failed: Login succeeded but no token returned',
    );

    expect(updateCredentialStatus).toHaveBeenCalledWith(
      'user-123',
      'decoy',
      'error',
      'Login failed: Login succeeded but no token returned',
    );
  });
});

function createCredential(overrides: Partial<CredentialRecord> = {}): CredentialRecord {
  return { ...baseCredential(), ...overrides };
}

function baseCredential(): CredentialRecord {
  return {
    userId: 'user-123',
    boardType: 'decoy',
    encryptedUsername: 'enc-user',
    encryptedPassword: 'enc-pass',
    auroraUserId: 42,
    auroraToken: null,
    syncStatus: 'active',
    syncError: null,
    credentialFailureCount: 0,
    lastCredentialFailureAt: null,
    lastSyncAt: null,
    lastSyncAttemptAt: null,
    consecutiveFailures: 0,
  };
}

describe('SyncRunner shared-sync per-board throttle', () => {
  beforeEach(() => {
    mockSyncSharedData.mockReset();
    mockSyncSharedData.mockResolvedValue({ complete: true, results: {}, newClimbs: [] });
    mockSyncAuroraBoardLocations.mockReset();
    mockSyncAuroraBoardLocations.mockResolvedValue({ boardsSeen: 0, boardsUpserted: 0, boardsSkipped: 0 });
    mockCrawlGymWalls.mockReset();
    mockCrawlGymWalls.mockResolvedValue(0);
    mockFindGymsDueForWallCrawl.mockReset();
    mockFindGymsDueForWallCrawl.mockResolvedValue([]);
    mockClaimSharedSyncSlot.mockReset();
    mockStampSharedSyncFinished.mockReset();
    mockStampSharedSyncFinished.mockResolvedValue(true);
    mockReadSharedSyncCursor.mockReset();
    mockReadSharedSyncCursor.mockResolvedValue(new Date(Date.now() - 60_000));
    // postgres-js is lazy; getClient() builds a client object but won't open a
    // connection until something runs a query. These tests never get there
    // because syncSharedData and the cooldown queries are mocked.
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
  });

  it('claims the persisted cooldown slot before running, keyed on the board', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'token-abc', 'user-1');

    expect(mockClaimSharedSyncSlot).toHaveBeenCalledTimes(1);
    expect(mockClaimSharedSyncSlot.mock.calls[0][1]).toMatchObject({
      boardType: 'decoy',
      cursorName: SHARED_SYNC_COOLDOWN_CURSOR,
      cooldownMs: 60_000,
    });
    expect(mockSyncSharedData).toHaveBeenCalledTimes(1);
    expect(mockSyncSharedData).toHaveBeenCalledWith(expect.anything(), 'decoy', 'token-abc', expect.any(Function), {});
    expect(mockSyncAuroraBoardLocations).toHaveBeenCalledTimes(1);
  });

  it('skips the whole run when the slot is already claimed', async () => {
    // The refusal every instance-2 and every within-cooldown cycle gets.
    mockClaimSharedSyncSlot.mockResolvedValue(null);
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'token-1', 'user-1');

    expect(mockSyncSharedData).not.toHaveBeenCalled();
    expect(mockSyncAuroraBoardLocations).not.toHaveBeenCalled();
    // Nothing to re-stamp: we never held the slot, so touching the cursor would
    // extend another instance's cooldown.
    expect(mockStampSharedSyncFinished).not.toHaveBeenCalled();
  });

  it('re-stamps the cursor after a successful run so the cooldown starts at the end', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');

    expect(mockStampSharedSyncFinished).toHaveBeenCalledTimes(1);
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      boardType: 'decoy',
      cursorName: SHARED_SYNC_COOLDOWN_CURSOR,
      claimToken: '2026-07-31 23:00:00.000000',
      fullCooldownMs: 60_000,
      nextCooldownMs: 60_000,
    });
  });

  it('keeps the full cooldown after an unknown failure, so a broken board does not loop every cycle', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockSyncSharedData.mockRejectedValueOnce(new Error('aurora down'));
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');

    expect(mockSyncAuroraBoardLocations).not.toHaveBeenCalled();
    expect(mockStampSharedSyncFinished).toHaveBeenCalledTimes(1);
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      fullCooldownMs: 60_000,
      nextCooldownMs: 60_000,
    });
  });

  it('uses a five-minute cooldown after a transient Aurora shared-sync failure', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({
        code: 'http',
        message: 'Aurora HTTP 503 Service Unavailable',
        status: 503,
      }),
    );
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60 * 60 * 1000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      fullCooldownMs: 60 * 60 * 1000,
      nextCooldownMs: 5 * 60 * 1000,
    });
  });

  it('keeps the full cooldown after a permanent Aurora client failure', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({
        code: 'http',
        message: 'Aurora HTTP 404 Not Found',
        status: 404,
      }),
    );
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60 * 60 * 1000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      fullCooldownMs: 60 * 60 * 1000,
      nextCooldownMs: 60 * 60 * 1000,
    });
  });

  it('uses the transient cooldown when the location refresh fails with a canonical network error', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockSyncAuroraBoardLocations.mockRejectedValueOnce(
      new AuroraRequestError({
        code: 'network',
        message: 'Aurora pins request failed',
      }),
    );
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60 * 60 * 1000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');

    expect(mockSyncSharedData).toHaveBeenCalledTimes(1);
    expect(mockSyncAuroraBoardLocations).toHaveBeenCalledTimes(1);
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      fullCooldownMs: 60 * 60 * 1000,
      nextCooldownMs: 5 * 60 * 1000,
    });
  });

  it('swallows lost claim ownership without reporting a credential failure', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockStampSharedSyncFinished.mockResolvedValue(false);
    const onError = vi.fn();
    const logs: string[] = [];
    const runner = new SyncRunner({
      sharedSyncCooldownMs: 60_000,
      onError,
      onLog: (message) => logs.push(message),
    });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await expect(runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1')).resolves.toBeUndefined();

    expect(onError).not.toHaveBeenCalled();
    expect(logs.some((message) => message.includes('leaving the newer cursor intact'))).toBe(true);
  });

  it('a claim DB error never escapes into the credential status', async () => {
    // By this point the user-half of the cycle has committed and been marked
    // active, so an error from a cooldown query must not bubble out of
    // maybeRunSharedSync and record a credential failure for a user whose sync
    // actually succeeded. The in-memory Map could never fail this way.
    mockClaimSharedSyncSlot.mockRejectedValue(new Error('connection reset'));
    const onError = vi.fn();
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000, onError });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await expect(runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1')).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalled();
    expect(mockSyncSharedData).not.toHaveBeenCalled();
  });

  it('a re-stamp DB error never escapes either, on the success path or the failure path', async () => {
    // Same reasoning for the finally-block stamp. Worst case of a missed stamp
    // is that the cooldown measures from the start of the run instead of its end.
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockStampSharedSyncFinished.mockRejectedValue(new Error('connection reset'));
    const onError = vi.fn();
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000, onError });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await expect(runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1')).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalled();

    // And when the shared sync itself also failed — the path where the old code
    // ran a second stamp from inside the catch, so a throwing stamp escaped.
    onError.mockClear();
    mockSyncSharedData.mockRejectedValueOnce(new Error('aurora down'));
    await expect(runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1')).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalled();
  });

  it('claims per board independently', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('decoy', 'tok', 'u1');
    await runnerPrivates.maybeRunSharedSync('tension', 'tok', 'u2');
    await runnerPrivates.maybeRunSharedSync('grasshopper', 'tok', 'u3');

    // One cursor row per board, so a busy board never throttles a quiet one.
    expect(mockClaimSharedSyncSlot.mock.calls.map((call) => call[1].boardType)).toEqual([
      'decoy',
      'tension',
      'grasshopper',
    ]);
    expect(mockSyncSharedData.mock.calls.map((call) => call[1])).toEqual(['decoy', 'tension', 'grasshopper']);
  });

  it('crawls a slice of gym walls on the same borrowed token', async () => {
    // Reuses the shared sync's credential rather than opening a session of its
    // own — a second login per cycle would double the auth load on a real
    // climber's account for nothing.
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockFindGymsDueForWallCrawl.mockResolvedValue(['tension:269111', 'tension:253398']);
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('tension', 'borrowed-token', 'user-1');

    expect(mockCrawlGymWalls).toHaveBeenCalledTimes(1);
    expect(mockCrawlGymWalls.mock.calls[0][0]).toMatchObject({
      board: 'tension',
      sourceKeys: ['tension:269111', 'tension:253398'],
    });
  });

  it('skips the crawl entirely when no gym is due', async () => {
    // The weekly floor is what makes this self-throttling: once the fleet is
    // covered, most cycles must cost nothing at all.
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockFindGymsDueForWallCrawl.mockResolvedValue([]);
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('tension', 'borrowed-token', 'user-1');

    expect(mockCrawlGymWalls).not.toHaveBeenCalled();
  });

  it('never lets a crawl failure reach the credential, and never fails the shared sync', async () => {
    // THE load-bearing guarantee of the borrowed-credential design. The token
    // belongs to a real climber; if a crawl error escaped it would be recorded
    // against their credential and could quarantine their personal sync. Catalog
    // upkeep must never cost a user their account sync.
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockFindGymsDueForWallCrawl.mockResolvedValue(['tension:269111']);
    mockCrawlGymWalls.mockRejectedValue(new Error('aurora exploded mid-crawl'));
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    const recordSyncFailure = vi.spyOn(runnerPrivates, 'recordSyncFailure');

    await expect(runnerPrivates.maybeRunSharedSync('tension', 'borrowed-token', 'user-1')).resolves.toBeUndefined();

    expect(recordSyncFailure).not.toHaveBeenCalled();
    // The shared sync itself still counts as a success, so the cooldown is
    // stamped normally rather than dropping to the transient retry window.
    expect(mockStampSharedSyncFinished).toHaveBeenCalledTimes(1);
  });

  it("extends the shared-sync slot for Aurora's Retry-After on the daemon piggyback path too", async () => {
    // This path has no borrowed donor to hold (it runs on the real user's own
    // token), but the slot is the same per-board cursor runSharedSyncJob holds
    // — without this, a one-hour Retry-After was followed by another crawl
    // after the flat five-minute transient cooldown.
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    mockFindGymsDueForWallCrawl.mockResolvedValue(['tension:269111']);
    mockCrawlGymWalls.mockRejectedValue(
      new AuroraRequestError({ code: 'rate_limited', message: 'slow down', status: 429, retryAfterMs: 3_600_000 }),
    );
    const runner = new SyncRunner({ sharedSyncCooldownMs: 50 * 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await expect(runnerPrivates.maybeRunSharedSync('tension', 'borrowed-token', 'user-1')).resolves.toBeUndefined();

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      nextCooldownMs: 5 * 60_000,
      providerHoldMs: 3_600_000,
    });
  });

  it("lets a crawl's rate limit escape crawlGymWallSlice instead of swallowing it", async () => {
    // Unlike an ordinary crawl failure (tested above), a 429 from the crawl is a
    // real hold, not a per-gym blip. It must reach runBoardSharedWork's caller so
    // that, on the runSharedSyncJob scheduled path, the shared-sync slot and the
    // borrowed donor get parked for it — swallowing it here would keep the crawl
    // contacting Aurora for the rest of the slice during the hold. (The daemon's
    // maybeRunSharedSync piggyback path has no borrowed-donor concept to hold —
    // it runs on the real user's own token — so it only extends the shared-sync
    // slot for the Retry-After, not a donor hold.)
    mockFindGymsDueForWallCrawl.mockResolvedValue(['tension:269111']);
    const rateLimited = new AuroraRequestError({
      code: 'rate_limited',
      message: 'slow down',
      status: 429,
      retryAfterMs: 3_600_000,
    });
    mockCrawlGymWalls.mockRejectedValue(rateLimited);
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await expect(runnerPrivates.crawlGymWallSlice('tension', 'borrowed-token')).rejects.toBe(rateLimited);
  });

  it('does not crawl walls for a board with no location support', async () => {
    mockClaimSharedSyncSlot.mockResolvedValue('2026-07-31 23:00:00.000000');
    const runner = new SyncRunner({ sharedSyncCooldownMs: 60_000 });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    await runnerPrivates.maybeRunSharedSync('kilter', 'token-abc', 'user-1');

    expect(mockCrawlGymWalls).not.toHaveBeenCalled();
  });
});

describe('sharedSyncCooldownAfterError', () => {
  const transientError = new AuroraRequestError({
    code: 'timeout',
    message: 'Aurora request timed out',
  });

  it('clamps the transient retry to five minutes for the default one-hour cooldown', () => {
    expect(sharedSyncCooldownAfterError(transientError, 60 * 60 * 1000)).toBe(5 * 60 * 1000);
  });

  it('does not lengthen a configured cooldown shorter than five minutes', () => {
    expect(sharedSyncCooldownAfterError(transientError, 60_000)).toBe(60_000);
  });

  it('keeps the full configured cooldown at the five-minute boundary and for unknown errors', () => {
    expect(sharedSyncCooldownAfterError(transientError, 5 * 60 * 1000)).toBe(5 * 60 * 1000);
    expect(sharedSyncCooldownAfterError(new Error('database failed'), 60 * 60 * 1000)).toBe(60 * 60 * 1000);
  });
});

describe('SyncRunner per-user fault isolation', () => {
  it('continues syncing remaining users when one user throws a SQL error', async () => {
    vi.useFakeTimers();
    try {
      const runner = new SyncRunner();
      const runnerPrivates = runner as unknown as SyncRunnerPrivates;

      const credA = createCredential({ userId: 'user-A' });
      const credB = createCredential({ userId: 'user-B' });
      const credC = createCredential({ userId: 'user-C' });

      vi.spyOn(runnerPrivates, 'getActiveCredentials').mockResolvedValue([credA, credB, credC]);

      const dbError = new Error(
        'Database error [code=23503 constraint=board_walls_layout_fk table=board_walls]: detail=Key not present',
      );
      const syncSingle = vi.spyOn(runnerPrivates, 'syncSingleCredential').mockImplementation(async (cred) => {
        if (cred.userId === 'user-B') throw dbError;
      });
      // recordSyncFailure would open a real DB connection; stub it and assert it
      // fires for the failed credential — the deprecated `all` path must stamp
      // the attempt clock + backoff counter exactly like syncNextUser.
      const recordSyncFailure = vi.spyOn(runnerPrivates, 'recordSyncFailure').mockResolvedValue(undefined);

      const syncPromise = runner.syncAllUsers();
      // syncAllUsers sleeps 10s after each successful credential — fast-forward through them
      await vi.runAllTimersAsync();
      const summary = await syncPromise;

      expect(syncSingle).toHaveBeenCalledTimes(3);
      expect(summary.total).toBe(3);
      expect(summary.successful).toBe(2);
      expect(summary.failed).toBe(1);
      expect(summary.errors).toEqual([
        {
          userId: 'user-B',
          boardType: 'decoy',
          error: dbError.message,
        },
      ]);
      // The one failed credential is stamped; the two successes are not (their
      // scheduler fields are cleared on the success path inside syncSingleCredential).
      expect(recordSyncFailure).toHaveBeenCalledTimes(1);
      expect(recordSyncFailure).toHaveBeenCalledWith(credB, dbError.message);
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncNextUser does not throw on a SQL error and reports it in the summary', async () => {
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    const cred = createCredential({ userId: 'user-X' });
    vi.spyOn(runnerPrivates, 'getNextCredentialToSync').mockResolvedValue(cred);

    const dbError = new Error('Database error [code=23503 constraint=board_walls_user_fk table=board_walls]');
    vi.spyOn(runnerPrivates, 'syncSingleCredential').mockRejectedValue(dbError);
    // recordSyncFailure would open a real DB connection; stub it and assert it
    // was invoked (the scheduler/observability stamping is covered separately).
    const recordSyncFailure = vi.spyOn(runnerPrivates, 'recordSyncFailure').mockResolvedValue(undefined);

    const summary = await runner.syncNextUser();

    expect(summary).toEqual({
      total: 1,
      successful: 0,
      failed: 1,
      errors: [
        {
          userId: 'user-X',
          boardType: 'decoy',
          error: dbError.message,
        },
      ],
    });
    // Every failure stamps the attempt clock + backoff counter + last error so
    // the credential rotates out and backs off instead of wedging the queue.
    expect(recordSyncFailure).toHaveBeenCalledWith(cred, dbError.message);
  });
});

describe('SyncRunner.recordSyncFailure', () => {
  it('stamps the attempt clock, bumps consecutive_failures, and records last_sync_error', async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
    const updates: Array<Record<string, unknown>> = [];
    const dbShim = {
      update() {
        return {
          set(payload: Record<string, unknown>) {
            updates.push(payload);
            return { where: () => Promise.resolve() };
          },
        };
      },
    };

    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates & {
      getClient: () => { client: unknown; db: unknown };
    };
    vi.spyOn(runnerPrivates, 'getClient').mockReturnValue({ client: {}, db: dbShim });

    await runnerPrivates.recordSyncFailure(createCredential({ userId: 'user-Z' }), 'aurora exploded');

    expect(updates).toHaveLength(1);
    expect(updates[0].lastSyncAttemptAt).toBeInstanceOf(Date);
    expect(updates[0].lastSyncError).toBe('aurora exploded');
    // consecutive_failures is a SQL increment expression (COALESCE(...) + 1),
    // not a literal, so just assert it is present in the write.
    expect(updates[0].consecutiveFailures).toBeDefined();
    // A transient/generic failure must NOT touch the user-facing status/error.
    expect(updates[0].syncStatus).toBeUndefined();
    expect(updates[0].syncError).toBeUndefined();
    // A failed cycle must NEVER advance last_sync_at — that is the user-facing
    // "last successful sync" and only the success path may stamp it.
    expect(updates[0].lastSyncAt).toBeUndefined();
  });

  it('logs a FLAPPING event exactly when consecutive_failures crosses the threshold', async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
    const dbShim = {
      update() {
        return { set: () => ({ where: () => Promise.resolve() }) };
      },
    };

    const runFor = async (priorConsecutiveFailures: number): Promise<string[]> => {
      const logs: string[] = [];
      const runner = new SyncRunner({ onLog: (msg) => logs.push(msg) });
      const runnerPrivates = runner as unknown as SyncRunnerPrivates & {
        getClient: () => { client: unknown; db: unknown };
      };
      vi.spyOn(runnerPrivates, 'getClient').mockReturnValue({ client: {}, db: dbShim });
      await runnerPrivates.recordSyncFailure(
        createCredential({ consecutiveFailures: priorConsecutiveFailures }),
        'aurora exploded',
      );
      return logs;
    };

    // Threshold is 5: the 5th consecutive failure (prior 4 → new 5) fires once.
    const atThreshold = await runFor(4);
    expect(atThreshold.some((msg) => msg.includes('CREDENTIAL FLAPPING'))).toBe(true);
    expect(atThreshold.find((msg) => msg.includes('CREDENTIAL FLAPPING'))).toContain('consecutiveFailures=5');

    // One below the threshold (new 4): no flap yet.
    const belowThreshold = await runFor(3);
    expect(belowThreshold.some((msg) => msg.includes('CREDENTIAL FLAPPING'))).toBe(false);

    // Already past the threshold (new 6): no repeat — the crossing already fired.
    const pastThreshold = await runFor(5);
    expect(pastThreshold.some((msg) => msg.includes('CREDENTIAL FLAPPING'))).toBe(false);
  });
});

describe('SyncRunner.recordInvalidCredentialFailure quarantine event', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
  });

  it('logs a QUARANTINED event only when the credential expires (2nd failure)', async () => {
    const secondFailureLogs: string[] = [];
    const { runner: secondRunner } = refusalRunner(createCredential({ credentialFailureCount: 1 }), (msg) =>
      secondFailureLogs.push(msg),
    );
    const secondPrivates = secondRunner as unknown as SyncRunnerPrivates;

    const secondResult = await secondPrivates.recordInvalidCredentialFailure(
      createCredential({ credentialFailureCount: 1 }),
      'Login failed: Invalid username or password',
    );

    expect(secondResult).toEqual({
      storedErrorMessage: expect.stringContaining('expired after 2 failed credential attempts'),
      status: 'expired',
      quarantined: true,
    });
    const quarantineLine = secondFailureLogs.find((msg) => msg.includes('CREDENTIAL QUARANTINED'));
    expect(quarantineLine).toBeDefined();
    expect(quarantineLine).toContain('reason=invalid_credentials');

    // First failure (count 0 → 1): still 'error', no quarantine event.
    const firstFailureLogs: string[] = [];
    const { runner: firstRunner } = refusalRunner(createCredential(), (msg) => firstFailureLogs.push(msg));
    const firstPrivates = firstRunner as unknown as SyncRunnerPrivates;

    const firstResult = await firstPrivates.recordInvalidCredentialFailure(
      createCredential({ credentialFailureCount: 0 }),
      'Login failed: Invalid username or password',
    );

    expect(firstResult.status).toBe('error');
    expect(firstResult.quarantined).toBe(false);
    expect(firstFailureLogs.some((msg) => msg.includes('CREDENTIAL QUARANTINED'))).toBe(false);
  });
});

describe('SyncRunner enriched onError context', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
  });

  it('reports the post-attempt failure ledger from a CredentialSyncError', async () => {
    const contexts: SyncErrorContext[] = [];
    const runner = new SyncRunner({ onError: (_error, context) => contexts.push(context) });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'getNextCredentialToSync').mockResolvedValue(
      createCredential({ userId: 'user-Q', syncStatus: 'error', consecutiveFailures: 1 }),
    );
    vi.spyOn(runnerPrivates, 'recordSyncFailure').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'syncSingleCredential').mockRejectedValue(
      new CredentialSyncError('Login failed: bad (expired ...)', { syncStatus: 'expired', quarantined: true }),
    );

    await runner.syncNextUser();

    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toEqual({
      userId: 'user-Q',
      board: 'decoy',
      boardType: 'decoy',
      syncStatus: 'expired',
      consecutiveFailures: 2,
      quarantined: true,
    });
  });

  it('falls back to pre-attempt status with quarantined=false for a generic (DB) error', async () => {
    const contexts: SyncErrorContext[] = [];
    const runner = new SyncRunner({ onError: (_error, context) => contexts.push(context) });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;

    vi.spyOn(runnerPrivates, 'getNextCredentialToSync').mockResolvedValue(
      createCredential({ userId: 'user-D', syncStatus: 'active', consecutiveFailures: 0 }),
    );
    vi.spyOn(runnerPrivates, 'recordSyncFailure').mockResolvedValue(undefined);
    vi.spyOn(runnerPrivates, 'syncSingleCredential').mockRejectedValue(new Error('Database error [code=23503]'));

    await runner.syncNextUser();

    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toEqual({
      userId: 'user-D',
      board: 'decoy',
      boardType: 'decoy',
      syncStatus: 'active',
      consecutiveFailures: 1,
      quarantined: false,
    });
  });
});

describe('formatSyncHealthSummary', () => {
  it('renders counts, backoff, and the oldest attempt as an ISO string', () => {
    const snapshot: SyncHealthSnapshot = {
      total: 12,
      active: 8,
      pending: 1,
      error: 2,
      expired: 1,
      inBackoff: 3,
      oldestAttemptAt: new Date('2026-01-02T03:04:05.000Z'),
    };
    expect(formatSyncHealthSummary(snapshot)).toBe(
      '[SyncRunner] Sync health: 12 aurora credentials — active=8 pending=1 error=2 expired=1; ' +
        'inBackoff=3; oldestAttempt=2026-01-02T03:04:05.000Z',
    );
  });

  it('renders "never" when some credential has never been attempted', () => {
    const snapshot: SyncHealthSnapshot = {
      total: 2,
      active: 1,
      pending: 1,
      error: 0,
      expired: 0,
      inBackoff: 0,
      oldestAttemptAt: null,
    };
    expect(formatSyncHealthSummary(snapshot)).toContain('oldestAttempt=never');
  });
});

describe('SyncRunner.getSyncHealthSnapshot', () => {
  beforeEach(() => {
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
  });

  // The aggregate SQL (counts + the `not credentialRetryReadySql()` backoff
  // filter) is exercised against Postgres in prod; the backoff predicate's
  // correctness is anchored by the tested JS mirror (isCredentialInBackoff in
  // credential-backoff.test.ts). This test pins the method's JS mapping: string
  // counts from postgres-js are coerced to numbers and a null min() stays null.
  it('coerces the aggregate row into a typed snapshot', async () => {
    const oldest = new Date('2026-05-06T07:08:09.000Z');
    const dbShim = {
      select: () => ({
        from: () => ({
          // postgres-js returns bigint counts as strings unless cast; assert
          // the Number() coercion holds even if a driver hands back strings.
          where: () =>
            Promise.resolve([
              {
                total: '9',
                active: 5,
                pending: '1',
                error: 2,
                expired: '1',
                inBackoff: 3,
                oldestAttemptAt: oldest,
              },
            ]),
        }),
      }),
    };

    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates & {
      getClient: () => { client: unknown; db: unknown };
    };
    vi.spyOn(runnerPrivates, 'getClient').mockReturnValue({ client: {}, db: dbShim });

    const snapshot = await runnerPrivates.getSyncHealthSnapshot();

    expect(snapshot).toEqual({
      total: 9,
      active: 5,
      pending: 1,
      error: 2,
      expired: 1,
      inBackoff: 3,
      oldestAttemptAt: oldest,
    });
  });

  // The regression that mattered. The test above models postgres-js's
  // string-ness for the COUNTS and then hands oldestAttemptAt a real Date —
  // the same blind spot the production code had, which is why nothing caught
  // `snapshot.oldestAttemptAt.toISOString is not a function` for a month. Drive
  // the raw Postgres text shape all the way through to the formatted line.
  it('formats a health summary when the driver hands back a raw timestamp string', async () => {
    const dbShim = {
      select: () => ({
        from: () => ({
          where: () =>
            Promise.resolve([
              {
                total: '4',
                active: '4',
                pending: '0',
                error: '0',
                expired: '0',
                inBackoff: '0',
                // `timestamp without time zone` as postgres-js yields it when
                // no column decoder is attached to the min() aggregate.
                oldestAttemptAt: '2026-05-06 07:08:09.123',
              },
            ]),
        }),
      }),
    };

    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates & {
      getClient: () => { client: unknown; db: unknown };
    };
    vi.spyOn(runnerPrivates, 'getClient').mockReturnValue({ client: {}, db: dbShim });

    const snapshot = await runnerPrivates.getSyncHealthSnapshot();

    // On main this throws instead of returning a line.
    expect(() => formatSyncHealthSummary(snapshot)).not.toThrow();
    expect(formatSyncHealthSummary(snapshot)).toContain('oldestAttempt=2026-05-06T07:08:09.123');
  });

  it('defaults counts to 0 and oldestAttemptAt to null when no rows come back', async () => {
    const dbShim = {
      select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }),
    };
    const runner = new SyncRunner();
    const runnerPrivates = runner as unknown as SyncRunnerPrivates & {
      getClient: () => { client: unknown; db: unknown };
    };
    vi.spyOn(runnerPrivates, 'getClient').mockReturnValue({ client: {}, db: dbShim });

    const snapshot = await runnerPrivates.getSyncHealthSnapshot();

    expect(snapshot).toEqual({
      total: 0,
      active: 0,
      pending: 0,
      error: 0,
      expired: 0,
      inBackoff: 0,
      oldestAttemptAt: null,
    });
  });
});

describe('SyncRunner.syncCredential concurrency', () => {
  it('refuses a second concurrent call on the same runner, and accepts the next one after', async () => {
    const runner = new SyncRunner({ onLog: () => {} });
    const runnerPrivates = runner as unknown as SyncRunnerPrivates;
    let finishFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => (finishFirst = resolve));
    const syncSingle = vi
      .spyOn(runnerPrivates, 'syncSingleCredential')
      .mockImplementationOnce(() => firstHeld)
      .mockResolvedValue(undefined);

    const first = runner.syncCredential(createCredential({ userId: 'user-first' }));
    // The second call arrives while the first is still awaiting its sync.
    await expect(runner.syncCredential(createCredential({ userId: 'user-second' }))).rejects.toThrow('already syncing');
    finishFirst();
    await expect(first).resolves.toEqual({ status: 'active' });

    await expect(runner.syncCredential(createCredential({ userId: 'user-third' }))).resolves.toEqual({
      status: 'active',
    });
    expect(syncSingle).toHaveBeenCalledTimes(2);
  });
});

function donorCredential(overrides: Partial<CredentialRecord> = {}): CredentialRecord {
  return {
    userId: 'donor-user',
    boardType: 'tension',
    encryptedUsername: 'enc-user',
    encryptedPassword: 'enc-pass',
    auroraUserId: 7,
    auroraToken: 'enc-token',
    syncStatus: 'active',
    syncError: null,
    credentialFailureCount: 0,
    lastCredentialFailureAt: null,
    lastSyncAt: new Date('2026-09-27T10:00:00Z'),
    lastSyncAttemptAt: new Date('2026-09-27T10:00:00Z'),
    consecutiveFailures: 0,
    ...overrides,
  };
}

describe('SyncRunner.runSharedSyncJob (the aurora-shared-sync job)', () => {
  const injectedDb = {} as never;
  // The job's attempt fence: runs the batch on the database it was given.
  const transaction = vi.fn(async (callback: (tx: never) => Promise<unknown>) => callback(injectedDb)) as never;

  beforeEach(() => {
    for (const mock of [
      mockFindSharedSyncDonorCredential,
      mockClaimSharedSyncSlot,
      mockStampSharedSyncFinished,
      mockReadSharedSyncCursor,
      mockSyncSharedData,
      mockSyncAuroraBoardLocations,
      mockFindGymsDueForWallCrawl,
      mockDecrypt,
      mockSignIn,
    ]) {
      mock.mockReset();
    }
    mockDecrypt.mockImplementation((value: string) => `plain-${value}`);
    mockClaimSharedSyncSlot.mockResolvedValue('claim-token');
    mockStampSharedSyncFinished.mockResolvedValue(true);
    mockSyncSharedData.mockResolvedValue({});
    mockSyncAuroraBoardLocations.mockResolvedValue({});
    mockFindGymsDueForWallCrawl.mockResolvedValue([]);
  });

  it("borrows the donor's stored token, routes writes through the fence and stamps the slot", async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    const result = await runner.runSharedSyncJob('tension', { transaction, cooldownMs: 50 * 60_000 });

    expect(result).toEqual({ status: 'synced', tokenSource: 'stored' });
    expect(mockFindSharedSyncDonorCredential.mock.calls[0][1]).toMatchObject({ boardType: 'tension' });
    expect(mockClaimSharedSyncSlot.mock.calls[0][1]).toMatchObject({
      boardType: 'tension',
      cursorName: SHARED_SYNC_COOLDOWN_CURSOR,
      cooldownMs: 50 * 60_000,
    });
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockSyncSharedData).toHaveBeenCalledWith(injectedDb, 'tension', 'plain-enc-token', expect.any(Function), {
      transaction,
    });
    // The locations sync gets the same fence.
    expect(mockSyncAuroraBoardLocations.mock.calls[0][0]).toMatchObject({ board: 'tension', transaction });
    // The claim and the stamp ran inside the fence too.
    expect(vi.mocked(transaction as (callback: unknown) => Promise<unknown>).mock.calls.length).toBeGreaterThanOrEqual(
      2,
    );
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      claimToken: 'claim-token',
      fullCooldownMs: 50 * 60_000,
      // Backdated by the run's length: measured from the claim, not the end.
      nextCooldownMs: expect.toSatisfy((value: number) => value <= 50 * 60_000 && value > 50 * 60_000 - 5_000),
    });
  });

  it('measures the cooldown from the claim, so a long run never makes the next hourly tick wait', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    let now = Date.parse('2026-09-27T11:07:00Z');
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    // The shared sync takes 20 minutes.
    mockSyncSharedData.mockImplementation(async () => {
      now += 20 * 60_000;
      return {};
    });
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await runner.runSharedSyncJob('tension', { cooldownMs: 50 * 60_000 });

    clock.mockRestore();
    // The marker is backdated by 20 minutes: 50 minutes from the claim, 30 from the end.
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      fullCooldownMs: 50 * 60_000,
      nextCooldownMs: 30 * 60_000,
    });
  });

  it('claims as its run, so a retry after an abort re-claims the slot the stopped attempt could not re-stamp', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    const shutdown = new AbortController();
    // The run is stopped mid-sync; its fence refuses every write after that,
    // including the five-minute re-stamp on the way out.
    mockSyncSharedData.mockImplementationOnce(async () => {
      shutdown.abort();
      throw new Error('aborted');
    });
    const fence = vi.fn(async (callback: (tx: never) => Promise<unknown>) => {
      if (shutdown.signal.aborted) throw new Error('attempt fence refused');
      return callback(injectedDb);
    }) as never;
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(
      runner.runSharedSyncJob('tension', { transaction: fence, signal: shutdown.signal, runId: 'run-7' }),
    ).rejects.toThrow('aborted');

    // The claim carried the run id (the database lets that run re-claim it;
    // see shared-sync-cooldown-cas.test.ts), and the refused re-stamp is swallowed.
    expect(mockClaimSharedSyncSlot.mock.calls[0][1]).toMatchObject({ ownerRunId: 'run-7' });
    expect(mockStampSharedSyncFinished).not.toHaveBeenCalled();
  });

  it('keeps the five-minute re-stamp for an ordinary provider failure', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'http', message: 'Aurora HTTP 503', status: 503 }),
    );
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(runner.runSharedSyncJob('tension', { transaction, runId: 'run-8' })).rejects.toThrow('503');

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({ nextCooldownMs: 5 * 60_000 });
  });

  it("closes the slot for Aurora's Retry-After and holds the donor, on a 429", async () => {
    mockDeferCredentialSyncAttempt.mockReset();
    mockDeferCredentialSyncAttempt.mockResolvedValue(undefined);
    // The donor as findSharedSyncDonorCredential returns it: its row id and
    // the link generation it was read under.
    mockFindSharedSyncDonorCredential.mockResolvedValue({ ...donorCredential(), id: 41n, linkGeneration: 'gen-a' });
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'rate_limited', message: 'slow down', status: 429, retryAfterMs: 3_600_000 }),
    );
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(runner.runSharedSyncJob('tension', { transaction, runId: 'run-9' })).rejects.toThrow('slow down');

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({
      nextCooldownMs: 5 * 60_000,
      providerHoldMs: 3_600_000,
    });
    expect(mockDeferCredentialSyncAttempt.mock.calls[0][1]).toMatchObject({
      userId: donorCredential().userId,
      boardType: donorCredential().boardType,
      delayMs: 3_600_000,
    });
    // Only the hold: no failure step is charged to a borrowed credential.
    expect(mockDeferCredentialSyncAttempt.mock.calls[0][1]).not.toHaveProperty('forgiveFailure');
    // Bound to the borrowed link, so a relink mid-run is left unheld.
    expect(mockDeferCredentialSyncAttempt.mock.calls[0][1]).toMatchObject({
      onlyLink: { id: 41n, linkGeneration: 'gen-a' },
    });
  });

  it('holds for at least the five-minute retry cooldown on a short Retry-After', async () => {
    mockDeferCredentialSyncAttempt.mockReset();
    mockDeferCredentialSyncAttempt.mockResolvedValue(undefined);
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'rate_limited', message: 'slow down', status: 429, retryAfterMs: 10_000 }),
    );
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(runner.runSharedSyncJob('tension', { transaction })).rejects.toThrow('slow down');

    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({ providerHoldMs: 5 * 60_000 });
  });

  it('does no work and claims nothing when the board has no healthy credential', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(null);
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    expect(await runner.runSharedSyncJob('decoy')).toEqual({ status: 'no_donor' });
    expect(mockClaimSharedSyncSlot).not.toHaveBeenCalled();
    expect(mockSyncSharedData).not.toHaveBeenCalled();
  });

  it('does no work when the cooldown slot is held, and leaves the slot alone', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockClaimSharedSyncSlot.mockResolvedValue(null);
    const lastRunAt = new Date('2026-09-27T11:30:00Z');
    mockReadSharedSyncCursor.mockResolvedValue(lastRunAt);
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    expect(await runner.runSharedSyncJob('tension')).toEqual({ status: 'cooldown', lastRunAt });
    expect(mockSyncSharedData).not.toHaveBeenCalled();
    expect(mockStampSharedSyncFinished).not.toHaveBeenCalled();
  });

  it('logs in once with the donor password when the stored token is rejected, without touching the credential', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockSyncSharedData
      .mockRejectedValueOnce(new AuroraRequestError({ code: 'http', message: 'Aurora HTTP 401', status: 401 }))
      .mockResolvedValueOnce({});
    mockSignIn.mockResolvedValue({ token: 'fresh-token' });
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });
    const updateCredentialStatus = vi.spyOn(runner as unknown as SyncRunnerPrivates, 'updateCredentialStatus');

    expect(await runner.runSharedSyncJob('decoy', { transaction })).toEqual({ status: 'synced', tokenSource: 'login' });
    expect(mockSignIn).toHaveBeenCalledWith('plain-enc-user', 'plain-enc-pass', { signal: undefined });
    expect(mockSyncSharedData.mock.calls[1][2]).toBe('fresh-token');
    expect(updateCredentialStatus).not.toHaveBeenCalled();
  });

  it('logs in once with the donor password when Aurora answers the stored token with 422 (expired session)', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockSyncSharedData
      .mockRejectedValueOnce(
        new AuroraRequestError({ code: 'invalid_credentials', message: 'Aurora HTTP 422', status: 422 }),
      )
      .mockResolvedValueOnce({});
    mockSignIn.mockResolvedValue({ token: 'fresh-token' });
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    expect(await runner.runSharedSyncJob('decoy', { transaction })).toEqual({ status: 'synced', tokenSource: 'login' });
    expect(mockSignIn).toHaveBeenCalledTimes(1);
    expect(mockSyncSharedData.mock.calls[1][2]).toBe('fresh-token');
  });

  it('does not log in again when the fresh login is itself rejected', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential({ auroraToken: null }));
    mockSignIn.mockResolvedValue({ token: 'fresh-token' });
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'invalid_credentials', message: 'Aurora HTTP 422', status: 422 }),
    );
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(runner.runSharedSyncJob('decoy')).rejects.toMatchObject({ code: 'invalid_credentials' });
    expect(mockSignIn).toHaveBeenCalledTimes(1);
    expect(mockSyncSharedData).toHaveBeenCalledTimes(1);
  });

  it('stops after the re-login when the job was stopped while it logged in', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'http', message: 'Aurora HTTP 401', status: 401 }),
    );
    const shutdown = new AbortController();
    mockSignIn.mockImplementation(async () => {
      shutdown.abort();
      return { token: 'fresh-token' };
    });
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    await expect(runner.runSharedSyncJob('decoy', { signal: shutdown.signal })).rejects.toThrow();

    // No second pass with the fresh token.
    expect(mockSyncSharedData).toHaveBeenCalledTimes(1);
  });

  it('logs in straight away when the donor has no stored token', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential({ auroraToken: null }));
    mockSignIn.mockResolvedValue({ token: 'fresh-token' });
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    expect(await runner.runSharedSyncJob('decoy')).toEqual({ status: 'synced', tokenSource: 'login' });
    expect(mockSyncSharedData.mock.calls[0][2]).toBe('fresh-token');
  });

  it('throws a failure after stamping the short cooldown for a transient error and the full one otherwise', async () => {
    mockFindSharedSyncDonorCredential.mockResolvedValue(donorCredential());
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });

    mockSyncSharedData.mockRejectedValueOnce(new AuroraRequestError({ code: 'timeout', message: 'timed out' }));
    await expect(runner.runSharedSyncJob('decoy', { cooldownMs: 60 * 60_000 })).rejects.toThrow('timed out');
    expect(mockStampSharedSyncFinished.mock.calls[0][1]).toMatchObject({ nextCooldownMs: 5 * 60_000 });

    mockSyncSharedData.mockRejectedValueOnce(
      new AuroraRequestError({ code: 'http', message: 'Aurora HTTP 400', status: 400 }),
    );
    await expect(runner.runSharedSyncJob('decoy', { cooldownMs: 60 * 60_000 })).rejects.toThrow('HTTP 400');
    expect(mockStampSharedSyncFinished.mock.calls[1][1].nextCooldownMs).toBeGreaterThan(60 * 60_000 - 5_000);

    // A database error is not Aurora's: the job's retry must be able to run.
    mockSyncSharedData.mockRejectedValueOnce(new Error('permission denied for table board_climbs'));
    await expect(runner.runSharedSyncJob('decoy', { cooldownMs: 60 * 60_000 })).rejects.toThrow('permission denied');
    expect(mockStampSharedSyncFinished.mock.calls[2][1]).toMatchObject({ nextCooldownMs: 5 * 60_000 });
  });

  it('refuses Kilter, which has its own catalog job', async () => {
    const runner = new SyncRunner({ db: injectedDb, onLog: () => {} });
    await expect(runner.runSharedSyncJob('kilter')).rejects.toThrow('Kilter has its own catalog sync');
  });
});

describe('SyncRunner daemon switch and claim', () => {
  beforeEach(() => {
    mockClaimNextCredentialForSync.mockReset();
    vi.unstubAllEnvs();
  });

  it('returns without claiming anything when SYNC_DAEMON_DISABLED=true', async () => {
    vi.stubEnv('SYNC_DAEMON_DISABLED', 'true');
    const lines: string[] = [];
    const runner = new SyncRunner({ db: {} as never, onLog: (line) => lines.push(line) });

    await runner.runDaemon({ minDelayMinutes: 0, maxDelayMinutes: 0 });

    expect(lines).toEqual([expect.stringContaining('SYNC_DAEMON_DISABLED=true')]);
    expect(mockClaimNextCredentialForSync).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('claims with excludeLeased, so it never syncs an account a worker holds', async () => {
    mockClaimNextCredentialForSync.mockResolvedValue(null);
    const runner = new SyncRunner({ db: {} as never, onLog: () => {} });

    await (runner as unknown as SyncRunnerPrivates).getNextCredentialToSync();

    expect(mockClaimNextCredentialForSync.mock.calls[0][1]).toMatchObject({ excludeLeased: true });
  });

  it('reports the Retry-After Aurora sent with a 429', async () => {
    mockDecrypt.mockImplementation((value: string) => `plain-${value}`);
    mockSignIn.mockRejectedValue(
      new AuroraRequestError({ code: 'rate_limited', message: 'slow down', status: 429, retryAfterMs: 90_000 }),
    );
    const runner = new SyncRunner({
      db: {} as never,
      transaction: async (callback) => callback({} as never),
      onLog: () => {},
      onError: () => {},
    });
    vi.spyOn(runner as unknown as SyncRunnerPrivates, 'recordSyncFailure').mockResolvedValue(undefined);

    const outcome = await runner.syncCredential(donorCredential());

    expect(outcome).toMatchObject({ status: 'error', transient: true, retryAfterMs: 90_000 });
  });
});

describe('the daemon pool honours DB_POOL_MAX', () => {
  // postgres.js connects on the first query, so building the pool opens nothing.
  type PoolPrivates = {
    getClient: () => { client: { options: { max: number }; end: () => Promise<void> } | null };
  };
  const previousPoolMax = process.env.DB_POOL_MAX;

  afterEach(() => {
    if (previousPoolMax === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = previousPoolMax;
  });

  async function poolMaxWith(poolMax: string | undefined): Promise<number> {
    if (poolMax === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = poolMax;
    process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://test:test@localhost:5432/test';
    const { client } = (new SyncRunner() as unknown as PoolPrivates).getClient();
    if (!client) throw new Error('A runner without an injected database owns its pool');
    try {
      return client.options.max;
    } finally {
      await client.end();
    }
  }

  it('keeps five connections when DB_POOL_MAX is unset', async () => {
    expect(await poolMaxWith(undefined)).toBe(5);
  });

  it('takes DB_POOL_MAX, so the connection budget can cap the daemon at 3', async () => {
    expect(await poolMaxWith('3')).toBe(3);
  });

  it('clamps DB_POOL_MAX to the shared two-connection floor', async () => {
    expect(await poolMaxWith('1')).toBe(2);
  });

  it('keeps five when DB_POOL_MAX is not a number', async () => {
    expect(await poolMaxWith('three')).toBe(5);
  });

  it('caps DB_POOL_MAX at 100, so a typo cannot exhaust the heap', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await poolMaxWith('100000')).toBe(100);
    } finally {
      warn.mockRestore();
    }
  });
});

it('positively admits only supported Aurora password providers, excluding MoonBoard migration credentials', () => {
  const query = new PgDialect().sqlToQuery(syncableAuroraCredentialsFilter()!);
  expect(query.sql).toContain('"board_type" in (');
  expect(query.params).toEqual([
    'pending',
    'active',
    'error',
    'tension',
    'decoy',
    'touchstone',
    'grasshopper',
    'soill',
  ]);
});
