import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { OfflineDatabase, QueryInvalidator } from '../../database';
import type { PendingMutation } from '../queue';

vi.mock('../queue', () => ({
  peekPending: vi.fn(),
  markCompleted: vi.fn().mockResolvedValue(undefined),
  recordFailure: vi.fn().mockResolvedValue(undefined),
  markDeadLetter: vi.fn().mockResolvedValue(undefined),
}));

// The owner check (#6824) reads the stamp; these suites are about other
// branches, so the database always belongs to the account that is signed in.
// drainer-outbox-owner.test.ts covers the check itself on a real database.
vi.mock('../../sync/local-user-owner', () => ({ getLocalUserId: async () => 'climber-1' }));
const signedInAsStampedOwner = async (): Promise<string> => 'climber-1';

vi.mock('../handlers', () => ({
  processMutation: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../error-classification', () => ({
  isGraphQLEmptyResponseError: vi.fn().mockReturnValue(false),
  isRetryable: vi.fn().mockReturnValue(false),
  isNetworkError: vi.fn().mockReturnValue(false),
  isServerUnavailableError: vi.fn().mockReturnValue(false),
  isServerFailureSignal: vi.fn().mockReturnValue(false),
  getErrorStatus: vi.fn().mockReturnValue(null),
  getRateLimitRetryAfterMs: vi.fn().mockReturnValue(null),
  isClimbReferenceToDeletedClimb: vi.fn().mockReturnValue(false),
}));

import {
  drainMutationQueue,
  __resetDrainerStateForTests,
  setSigningOut,
  setBackgrounded,
  isDraining,
  beginGlobalPurge,
} from '../drainer';
import { peekPending, markCompleted, recordFailure, markDeadLetter } from '../queue';
import { processMutation } from '../handlers';
import {
  isGraphQLEmptyResponseError,
  isRetryable,
  isNetworkError,
  isServerUnavailableError,
  isServerFailureSignal,
  getErrorStatus,
  getRateLimitRetryAfterMs,
  isClimbReferenceToDeletedClimb,
} from '../error-classification';

const mockPeekPending = peekPending as ReturnType<typeof vi.fn>;
const mockMarkCompleted = markCompleted as ReturnType<typeof vi.fn>;
const mockRecordFailure = recordFailure as ReturnType<typeof vi.fn>;
const mockMarkDeadLetter = markDeadLetter as ReturnType<typeof vi.fn>;
const mockProcessMutation = processMutation as ReturnType<typeof vi.fn>;
const mockIsGraphQLEmptyResponseError = isGraphQLEmptyResponseError as ReturnType<typeof vi.fn>;
const mockIsRetryable = isRetryable as ReturnType<typeof vi.fn>;
const mockIsNetworkError = isNetworkError as ReturnType<typeof vi.fn>;
const mockIsServerUnavailableError = isServerUnavailableError as ReturnType<typeof vi.fn>;
const mockIsServerFailureSignal = isServerFailureSignal as ReturnType<typeof vi.fn>;
const mockGetErrorStatus = getErrorStatus as ReturnType<typeof vi.fn>;
const mockGetRateLimitRetryAfterMs = getRateLimitRetryAfterMs as ReturnType<typeof vi.fn>;
const mockIsClimbReferenceToDeletedClimb = isClimbReferenceToDeletedClimb as ReturnType<typeof vi.fn>;

// The suite mocks the classifier so each branch can be driven in isolation. The
// #5295 cases below need the opposite: the REAL predicates, so the assertion is
// that a genuine transport shape reaches the drainer's no-strike branch rather
// than that a hand-set boolean does.
const realClassification = await vi.importActual<typeof import('../error-classification')>('../error-classification');

function useRealClassification(): void {
  mockIsGraphQLEmptyResponseError.mockImplementation(realClassification.isGraphQLEmptyResponseError);
  mockIsRetryable.mockImplementation(realClassification.isRetryable);
  mockIsNetworkError.mockImplementation(realClassification.isNetworkError);
  mockIsServerUnavailableError.mockImplementation(realClassification.isServerUnavailableError);
  mockIsServerFailureSignal.mockImplementation(realClassification.isServerFailureSignal);
  mockGetErrorStatus.mockImplementation(realClassification.getErrorStatus);
  mockGetRateLimitRetryAfterMs.mockImplementation(realClassification.getRateLimitRetryAfterMs);
  mockIsClimbReferenceToDeletedClimb.mockImplementation(realClassification.isClimbReferenceToDeletedClimb);
}

// Always online unless a test opts out — matches the onlineManager default and
// keeps every existing drain-behaviour test running as before.
const ONLINE = { isOnline: () => true, getSignedInUserId: signedInAsStampedOwner } as const;

function makeMutation(overrides: Partial<PendingMutation> = {}): PendingMutation {
  return {
    id: 1,
    table_name: 'boardsesh_ticks',
    operation: 'create',
    payload: '{}',
    idempotency_key: 'key-1',
    created_at: '2024-01-01T00:00:00Z',
    retry_count: 0,
    max_retries: 10,
    last_error: null,
    status: 'pending',
    ...overrides,
  };
}

const mockDb = {} as OfflineDatabase;

function createMockQueryClient() {
  return {
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
  } as unknown as QueryInvalidator;
}

const mockGraphqlFetch = vi.fn().mockResolvedValue({});

describe('drainMutationQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetDrainerStateForTests();
    mockPeekPending.mockResolvedValue([]);
    // Re-assert the factory defaults each test (clearAllMocks keeps implementations,
    // so a prior test's mockReturnValue(true) would otherwise leak forward).
    mockIsGraphQLEmptyResponseError.mockReturnValue(false);
    mockIsRetryable.mockReturnValue(false);
    mockIsNetworkError.mockReturnValue(false);
    mockIsServerUnavailableError.mockReturnValue(false);
    mockIsServerFailureSignal.mockReturnValue(false);
    mockGetErrorStatus.mockReturnValue(null);
    mockGetRateLimitRetryAfterMs.mockReturnValue(null);
    mockIsClimbReferenceToDeletedClimb.mockReturnValue(false);
    mockRecordFailure.mockResolvedValue({ status: 'pending', retryCount: 1 });
  });

  it('skips the drain entirely while offline', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValue([mutation]);
    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, isOnline: () => false });

    // Never even peeks the queue: no processing, no retry bump, no dead-letter.
    expect(mockPeekPending).not.toHaveBeenCalled();
    expect(mockProcessMutation).not.toHaveBeenCalled();
    expect(mockRecordFailure).not.toHaveBeenCalled();
    expect(mockMarkDeadLetter).not.toHaveBeenCalled();
  });

  it('leaves a write pending (no retry bump, no dead-letter) when the connection drops mid-drain', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValueOnce([mutation]);
    mockProcessMutation.mockRejectedValueOnce(new TypeError('Network request failed'));
    mockIsNetworkError.mockReturnValue(true);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    // The write stays pending to sync on reconnect — an offline blip must never
    // advance retry_count toward the dead-letter.
    expect(mockRecordFailure).not.toHaveBeenCalled();
    expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    expect(mockMarkCompleted).not.toHaveBeenCalled();
  });

  it('processes mutations in order', async () => {
    const mutationA = makeMutation({ id: 1, idempotency_key: 'key-a' });
    const mutationB = makeMutation({ id: 2, idempotency_key: 'key-b' });

    mockPeekPending.mockResolvedValueOnce([mutationA, mutationB]).mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockProcessMutation).toHaveBeenCalledTimes(2);
    expect(mockProcessMutation.mock.calls[0][0]).toBe(mutationA);
    expect(mockProcessMutation.mock.calls[1][0]).toBe(mutationB);
    expect(mockMarkCompleted).toHaveBeenCalledTimes(2);
    expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 1);
    expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 2);
  });

  it('emits acknowledgement only after the local queue row is completed', async () => {
    const mutation = makeMutation({ idempotency_key: 'tick-uuid' });
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    const onMutationStatus = vi.fn();
    mockMarkCompleted.mockImplementationOnce(async () => {
      expect(onMutationStatus).not.toHaveBeenCalled();
    });

    await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
      ...ONLINE,
      onMutationStatus,
    });

    expect(onMutationStatus).toHaveBeenCalledWith({
      tableName: 'boardsesh_ticks',
      operation: 'create',
      idempotencyKey: 'tick-uuid',
      status: 'acknowledged',
    });
  });

  it.each(['acknowledged', 'dead_letter'] as const)('includes a climb entity key on %s delivery', async (status) => {
    const mutation = makeMutation({
      table_name: 'board_climbs',
      idempotency_key: 'climb:update:operation',
      entity_key: 'climb:spray:climb-uuid',
    });
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    if (status === 'dead_letter') mockProcessMutation.mockRejectedValueOnce(new Error('Invalid climb'));
    const onMutationStatus = vi.fn();
    await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, { ...ONLINE, onMutationStatus });
    expect(onMutationStatus).toHaveBeenCalledWith({
      tableName: 'board_climbs',
      operation: 'create',
      idempotencyKey: 'climb:update:operation',
      entityKey: 'climb:spray:climb-uuid',
      status,
    });
  });

  it('reports a throwing mutation-status callback and continues delivering the batch', async () => {
    const mutationA = makeMutation({ id: 1, idempotency_key: 'tick-a' });
    const mutationB = makeMutation({ id: 2, idempotency_key: 'tick-b' });
    mockPeekPending.mockResolvedValueOnce([mutationA, mutationB]).mockResolvedValueOnce([]);
    const listenerError = new Error('listener failed');
    const onMutationStatus = vi.fn((event: { idempotencyKey: string }) => {
      if (event.idempotencyKey === 'tick-a') throw listenerError;
    });
    const onMutationStatusError = vi.fn();

    await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
      ...ONLINE,
      onMutationStatus,
      onMutationStatusError,
    });

    expect(onMutationStatus).toHaveBeenCalledTimes(2);
    expect(onMutationStatus.mock.calls[1]?.[0]).toEqual(expect.objectContaining({ idempotencyKey: 'tick-b' }));
    expect(onMutationStatusError).toHaveBeenCalledTimes(1);
    expect(onMutationStatusError).toHaveBeenCalledWith({
      error: listenerError,
      event: expect.objectContaining({ idempotencyKey: 'tick-a', status: 'acknowledged' }),
    });
    expect(mockMarkCompleted).toHaveBeenCalledTimes(2);
  });

  it('emits dead-letter delivery for exhausted retryable and non-retryable writes', async () => {
    const retryable = makeMutation({ id: 1, idempotency_key: 'retryable-tick' });
    const nonRetryable = makeMutation({ id: 2, idempotency_key: 'invalid-tick' });
    mockPeekPending.mockResolvedValueOnce([retryable]).mockResolvedValueOnce([nonRetryable]).mockResolvedValueOnce([]);
    mockProcessMutation.mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('invalid'));
    mockIsRetryable.mockReturnValueOnce(true).mockReturnValueOnce(false);
    mockRecordFailure.mockResolvedValueOnce({ status: 'dead_letter', retryCount: 10 });
    const onMutationStatus = vi.fn();

    await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
      ...ONLINE,
      maxCycleAttempts: 1,
      sleep: async () => {},
      onMutationStatus,
    });

    expect(onMutationStatus).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'retryable-tick', status: 'dead_letter' }),
    );
    expect(onMutationStatus).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'invalid-tick', status: 'dead_letter' }),
    );
  });

  // Issue #4315: a dead letter is a permanently lost user write, and until this
  // seam existed it produced no Sentry event and no analytics event anywhere.
  describe('dead-letter telemetry', () => {
    it('reports an exhausted retry budget with the bumped attempt count', async () => {
      const mutation = makeMutation({ id: 1, idempotency_key: 'tick-uuid', max_retries: 5 });
      mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(new Error('503 Service Unavailable'));
      mockIsRetryable.mockReturnValue(true);
      mockGetErrorStatus.mockReturnValue(503);
      mockRecordFailure.mockResolvedValueOnce({ status: 'dead_letter', retryCount: 5 });
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        maxCycleAttempts: 1,
        sleep: async () => {},
        onMutationDeadLettered,
      });

      expect(onMutationDeadLettered).toHaveBeenCalledTimes(1);
      expect(onMutationDeadLettered).toHaveBeenCalledWith(
        expect.objectContaining({
          tableName: 'boardsesh_ticks',
          operation: 'create',
          idempotencyKey: 'tick-uuid',
          reason: 'retries_exhausted',
          retryCount: 5,
          maxRetries: 5,
          status: 503,
          errorMessage: '503 Service Unavailable',
        }),
      );
      // The original throw rides along so the platform reporter can attach it
      // as `cause` — a synthetic wrapper with no cause classifies as nothing.
      expect(onMutationDeadLettered.mock.calls[0]?.[0].error).toBeInstanceOf(Error);
      expect(onMutationDeadLettered.mock.calls[0]?.[0].queuedForMs).toBeTypeOf('number');
    });

    it('reports a non-retryable rejection', async () => {
      const mutation = makeMutation({ id: 2, idempotency_key: 'invalid-tick', retry_count: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(new Error('400 Bad Request'));
      mockIsRetryable.mockReturnValue(false);
      mockGetErrorStatus.mockReturnValue(400);
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(onMutationDeadLettered).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'non_retryable', retryCount: 1, status: 400 }),
      );
    });

    it('does not fire on an acknowledged write', async () => {
      mockPeekPending.mockResolvedValueOnce([makeMutation({ id: 3 })]).mockResolvedValueOnce([]);
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(onMutationDeadLettered).not.toHaveBeenCalled();
    });

    // The regression that would silently re-break the "an offline write never
    // dead-letters for lack of a connection" contract: a network failure must
    // leave the row pending, so there is nothing to report.
    it('does not fire on a network error', async () => {
      // No trailing empty peek queued: the network branch breaks the cycle
      // immediately, so an unconsumed mockResolvedValueOnce would leak into the
      // next test and silently drain nothing there.
      mockPeekPending.mockResolvedValueOnce([makeMutation({ id: 4 })]);
      mockProcessMutation.mockRejectedValueOnce(new Error('Network request failed'));
      mockIsNetworkError.mockReturnValue(true);
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(onMutationDeadLettered).not.toHaveBeenCalled();
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    });

    it('survives a throwing reporter without aborting the drain or skipping the write', async () => {
      const failing = makeMutation({ id: 5, idempotency_key: 'invalid-tick' });
      const healthy = makeMutation({ id: 6, idempotency_key: 'tick-ok' });
      mockPeekPending.mockResolvedValueOnce([failing, healthy]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(new Error('400')).mockResolvedValueOnce(undefined);
      mockIsRetryable.mockReturnValue(false);
      const onMutationDeadLettered = vi.fn(() => {
        throw new Error('reporter exploded');
      });

      await expect(
        drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
          ...ONLINE,
          onMutationDeadLettered,
        }),
      ).resolves.toBeUndefined();

      expect(mockMarkDeadLetter).toHaveBeenCalledWith(mockDb, 5, '400');
      expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 6);
    });
  });

  it('stops processing on retryable error and increments retry', async () => {
    const mutationA = makeMutation({ id: 1 });
    const mutationB = makeMutation({ id: 2 });
    const mutationC = makeMutation({ id: 3 });

    mockPeekPending.mockResolvedValueOnce([mutationA, mutationB, mutationC]);

    const retryableError = new Error('Server unavailable');
    mockProcessMutation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(retryableError);
    mockIsRetryable.mockReturnValue(true);

    const queryClient = createMockQueryClient();

    // maxCycleAttempts:0 → give up the cycle on the first retryable hit (no
    // in-cycle backoff retry), exercising the single-pass stop behavior.
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, maxCycleAttempts: 0 });

    expect(mockMarkCompleted).toHaveBeenCalledTimes(1);
    expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 1);
    expect(mockRecordFailure).toHaveBeenCalledWith(mockDb, 2, 'Server unavailable');
    expect(mockProcessMutation).toHaveBeenCalledTimes(2);
  });

  it('dead-letters non-retryable error and continues processing', async () => {
    const mutationA = makeMutation({ id: 1 });
    const mutationB = makeMutation({ id: 2 });

    mockPeekPending.mockResolvedValueOnce([mutationA, mutationB]).mockResolvedValueOnce([]);

    const nonRetryableError = new Error('Validation failed');
    mockProcessMutation.mockRejectedValueOnce(nonRetryableError).mockResolvedValueOnce(undefined);
    mockIsRetryable.mockReturnValue(false);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockMarkDeadLetter).toHaveBeenCalledWith(mockDb, 1, 'Validation failed');
    expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 2);
    expect(mockProcessMutation).toHaveBeenCalledTimes(2);
  });

  it('records the failure atomically when a retryable error hits (dead-letter folded into recordFailure)', async () => {
    const mutation = makeMutation({ id: 5, retry_count: 9, max_retries: 10 });

    mockPeekPending.mockResolvedValueOnce([mutation]);

    const retryableError = new Error('Timeout');
    mockProcessMutation.mockRejectedValueOnce(retryableError);
    mockIsRetryable.mockReturnValue(true);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, maxCycleAttempts: 0 });

    // recordFailure does the retry bump AND the dead-letter transition in one
    // UPDATE; the drainer no longer issues a separate markDeadLetter for the
    // retryable-at-max case (that's the atomicity fix).
    expect(mockRecordFailure).toHaveBeenCalledWith(mockDb, 5, 'Timeout');
    expect(mockMarkDeadLetter).not.toHaveBeenCalled();
  });

  it('prevents concurrent drains', async () => {
    const mutation = makeMutation({ id: 1 });

    let resolveSlowProcess: () => void;
    const slowProcessPromise = new Promise<void>((resolve) => {
      resolveSlowProcess = resolve;
    });

    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValue([]);
    mockProcessMutation.mockImplementationOnce(() => slowProcessPromise);

    const queryClient = createMockQueryClient();

    const drainPromiseA = drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });
    const drainPromiseB = drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    resolveSlowProcess!();
    await Promise.all([drainPromiseA, drainPromiseB]);

    expect(mockPeekPending).toHaveBeenCalledTimes(2);
    expect(mockProcessMutation).toHaveBeenCalledTimes(1);
  });

  it('early-returns without touching the queue while sign-out is in progress', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValue([mutation]);

    const queryClient = createMockQueryClient();

    // Sign-out is wiping local data — a scheduler/listener drain must not run.
    setSigningOut(true);
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockPeekPending).not.toHaveBeenCalled();
    expect(mockProcessMutation).not.toHaveBeenCalled();

    // Once sign-out clears the guard, draining resumes normally.
    setSigningOut(false);
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });
    expect(mockProcessMutation).toHaveBeenCalledTimes(1);
  });

  it('aborts mid-batch when a sign-out wipe starts (and even completes) during a mutation send', async () => {
    // The drain tail hazard: graphqlFetch resolves the CURRENT auth token per
    // request, so a drain that keeps replaying after the account switch would
    // post the old user's queued writes into the NEW user's account. The
    // epoch check at the top of the per-mutation loop must stop the batch even
    // though the boolean flag is already false again by then.
    const first = makeMutation({ id: 1, idempotency_key: 'key-1' });
    const second = makeMutation({ id: 2, idempotency_key: 'key-2' });
    mockPeekPending.mockResolvedValue([first, second]);

    mockProcessMutation.mockImplementationOnce(async () => {
      // Wipe starts AND finishes while mutation #1 is on the wire.
      setSigningOut(true);
      setSigningOut(false);
    });

    const queryClient = createMockQueryClient();
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    // Mutation #2 must never have been sent.
    expect(mockProcessMutation).toHaveBeenCalledTimes(1);
    expect(mockPeekPending).toHaveBeenCalledTimes(1);
  });

  it('early-returns without touching the queue while the app is backgrounded', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValue([mutation]);

    const queryClient = createMockQueryClient();

    // Backgrounded (Sentry BOARDSESH-AN): further SQLite calls risk running
    // right as iOS suspends the process — a scheduler/listener drain must not
    // start until the app is foregrounded again.
    setBackgrounded(true);
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockPeekPending).not.toHaveBeenCalled();
    expect(mockProcessMutation).not.toHaveBeenCalled();

    // Once foregrounded, draining resumes normally.
    setBackgrounded(false);
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });
    expect(mockProcessMutation).toHaveBeenCalledTimes(1);
  });

  it('aborts mid-batch when the app backgrounds during a mutation send', async () => {
    const first = makeMutation({ id: 1, idempotency_key: 'key-1' });
    const second = makeMutation({ id: 2, idempotency_key: 'key-2' });
    mockPeekPending.mockResolvedValue([first, second]);

    mockProcessMutation.mockImplementationOnce(async () => {
      // The app backgrounds while mutation #1 is on the wire.
      setBackgrounded(true);
    });

    const queryClient = createMockQueryClient();
    try {
      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

      // Mutation #2 must never have been sent — issuing it risks a SQLite call
      // (markCompleted) landing right as the process suspends.
      expect(mockProcessMutation).toHaveBeenCalledTimes(1);
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
      // Sentry BOARDSESH-AN: mutation #1's send already succeeded, but
      // backgrounding was detected right after that network await — the
      // markCompleted SQLite write must be skipped too (row stays pending;
      // idempotency_key makes a resend on the next drain safe).
      expect(mockMarkCompleted).not.toHaveBeenCalled();
    } finally {
      // Explicit reset (not just relying on the next test's beforeEach —
      // __resetDrainerStateForTests already covers it, but a leaked `true`
      // would otherwise silently skip every subsequent test until then).
      setBackgrounded(false);
    }
  });

  it('Sentry BOARDSESH-AN: skips the failure-bookkeeping write when the app backgrounds right after a retryable error', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValue([mutation]);

    const retryableError = new Error('Server unavailable');
    mockProcessMutation.mockImplementationOnce(async () => {
      setBackgrounded(true);
      throw retryableError;
    });
    mockIsRetryable.mockReturnValue(true);

    const queryClient = createMockQueryClient();
    try {
      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

      // recordFailure would normally bump retry_count here — backgrounding must
      // pre-empt that SQLite write too, leaving the mutation pending as-is.
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    } finally {
      setBackgrounded(false);
    }
  });

  describe('one invalidation batch per drain (#6310)', () => {
    beforeEach(() => {
      mockPeekPending.mockReset().mockResolvedValue([]);
      mockProcessMutation.mockReset().mockResolvedValue(undefined);
      mockMarkCompleted.mockReset().mockResolvedValue(undefined);
      mockRecordFailure.mockReset().mockResolvedValue({ status: 'pending', retryCount: 1 });
      mockMarkDeadLetter.mockReset().mockResolvedValue(undefined);
    });

    function recordingQueryClient() {
      return { invalidateQueries: vi.fn<QueryInvalidator['invalidateQueries']>() };
    }

    function expectFavoriteBatch(queryClient: ReturnType<typeof recordingQueryClient>, staleOnly = false) {
      expect(queryClient.invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual(
        [
          ['searchClimbs'],
          ['infiniteSearchClimbs'],
          ['searchClimbsCount'],
          ['favoriteStatus'],
          ['smartPlaylist', 'LIKED_CLIMBS'],
          ['mySmartPlaylistCounts'],
        ].map((queryKey) => (staleOnly ? { queryKey, refetchType: 'none' } : { queryKey })),
      );
    }

    it('refreshes twelve favorites once after both peeks while acknowledging each immediately', async () => {
      const favorites = Array.from({ length: 12 }, (_, index) =>
        makeMutation({ id: index + 1, table_name: 'user_favorites', idempotency_key: `favorite-${index}` }),
      );
      mockPeekPending.mockResolvedValueOnce(favorites.slice(0, 10)).mockResolvedValueOnce(favorites.slice(10));
      const queryClient = recordingQueryClient();
      const callbackSnapshots: { invalidations: number; completed: number }[] = [];
      const onMutationStatus = vi.fn(() => {
        callbackSnapshots.push({
          invalidations: queryClient.invalidateQueries.mock.calls.length,
          completed: mockMarkCompleted.mock.calls.length,
        });
      });
      queryClient.invalidateQueries.mockImplementation(() => {
        expect(onMutationStatus).toHaveBeenCalledTimes(12);
        expect(mockPeekPending).toHaveBeenCalledTimes(3);
      });

      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, onMutationStatus });

      expect(onMutationStatus).toHaveBeenCalledTimes(12);
      expect(callbackSnapshots).toEqual(favorites.map((_, index) => ({ invalidations: 0, completed: index + 1 })));
      expectFavoriteBatch(queryClient);
    });

    it('deduplicates overlapping tables across a retry pass without delaying delivery callbacks', async () => {
      const favorite = makeMutation({ id: 1, table_name: 'user_favorites' });
      const tick = makeMutation({ id: 2 });
      const playlist = makeMutation({ id: 3, table_name: 'playlist_climbs' });
      mockPeekPending.mockResolvedValueOnce([favorite, tick]).mockResolvedValueOnce([tick, playlist]);
      mockProcessMutation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('temporary'));
      mockIsRetryable.mockReturnValue(true);
      const queryClient = recordingQueryClient();
      const onMutationStatus = vi.fn();
      const sleep = vi.fn(async () => {
        expect(onMutationStatus).toHaveBeenCalledTimes(1);
        expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
      });

      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, sleep, onMutationStatus });

      const filters = queryClient.invalidateQueries.mock.calls.map(([filter]) => filter);
      const heads = filters.map((filter) => filter.queryKey[0]);
      expect(filters).toHaveLength(21);
      expect(new Set(filters.map(({ queryKey }) => JSON.stringify(queryKey))).size).toBe(filters.length);
      expect(heads).toContain('localTicks');
      expect(heads).toContain('favoriteStatus');
      expect(heads).toContain('playlistClimbs');
      expect(filters.every((filter) => filter.refetchType === undefined && filter.predicate === undefined)).toBe(true);
      expect(onMutationStatus).toHaveBeenCalledTimes(3);
      expect(sleep).toHaveBeenCalledTimes(1);
    });

    it.each(['deleted-climb', 'retry-pending', 'retry-exhausted', 'permanent'] as const)(
      'includes %s bookkeeping in the same batch as a completed row',
      async (outcome) => {
        const mutationRows = [makeMutation({ id: 1, table_name: 'user_favorites' }), makeMutation({ id: 2 })];
        mockPeekPending.mockResolvedValueOnce(mutationRows);
        mockProcessMutation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('rejected'));
        mockIsClimbReferenceToDeletedClimb.mockReturnValue(outcome === 'deleted-climb');
        mockIsRetryable.mockReturnValue(outcome.startsWith('retry'));
        mockRecordFailure.mockResolvedValue({
          status: outcome === 'retry-exhausted' ? 'dead_letter' : 'pending',
          retryCount: 2,
        });
        const queryClient = recordingQueryClient();
        // Reporters intentionally swallow errors; record timing and assert outside
        // them so a failed guard cannot be mistaken for a reporting failure.
        const invalidationCountsAtDelivery: number[] = [];
        const onMutationStatus = vi.fn(() => {
          invalidationCountsAtDelivery.push(queryClient.invalidateQueries.mock.calls.length);
        });
        const onMutationDeadLettered = vi.fn(() => {
          invalidationCountsAtDelivery.push(queryClient.invalidateQueries.mock.calls.length);
        });

        await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, {
          ...ONLINE,
          maxCycleAttempts: 0,
          onMutationStatus,
          onMutationDeadLettered,
        });

        const heads = queryClient.invalidateQueries.mock.calls.map(([filters]) => filters.queryKey[0]);
        // The first favorite cannot supply tick-only keys: removing invalidation
        // from any outcome branch must lose localTicks and fail this guard.
        expect(heads).toContain('localTicks');
        expect(heads).toContain('favoriteStatus');
        const keys = queryClient.invalidateQueries.mock.calls.map(([{ queryKey }]) => JSON.stringify(queryKey));
        expect(keys).toHaveLength(18);
        expect(new Set(keys).size).toBe(keys.length);
        expect(heads.filter((head) => head === 'searchClimbs')).toHaveLength(1);
        expect(heads.filter((head) => head === 'infiniteSearchClimbs')).toHaveLength(1);
        expect(invalidationCountsAtDelivery.every((count) => count === 0)).toBe(true);
        expect(mockMarkCompleted).toHaveBeenCalledTimes(outcome === 'deleted-climb' ? 2 : 1);
        expect(mockRecordFailure).toHaveBeenCalledTimes(outcome.startsWith('retry') ? 1 : 0);
        expect(mockMarkDeadLetter).toHaveBeenCalledTimes(outcome === 'permanent' ? 1 : 0);
        expect(onMutationStatus).toHaveBeenCalledTimes(outcome === 'retry-pending' ? 1 : 2);
        expect(onMutationDeadLettered).toHaveBeenCalledTimes(
          outcome === 'retry-exhausted' || outcome === 'permanent' ? 1 : 0,
        );
      },
    );

    it.each(['network', 'peek', 'bookkeeping', 'sleep'] as const)(
      'flushes earlier completed rows after a later %s failure',
      async (failureLocation) => {
        const completed = makeMutation({ id: 1, table_name: 'user_favorites' });
        const interrupted = makeMutation({ id: 2 });
        mockPeekPending.mockResolvedValueOnce(failureLocation === 'peek' ? [completed] : [completed, interrupted]);
        const failure = new Error(`late ${failureLocation} failure`);
        const queryClient = recordingQueryClient();
        const sleep = vi.fn().mockRejectedValue(failure);
        if (failureLocation === 'peek') mockPeekPending.mockRejectedValueOnce(failure);
        else {
          mockProcessMutation.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);
          mockIsNetworkError.mockReturnValue(failureLocation === 'network');
          mockIsRetryable.mockReturnValue(failureLocation === 'bookkeeping' || failureLocation === 'sleep');
          if (failureLocation === 'bookkeeping') mockRecordFailure.mockRejectedValueOnce(failure);
        }

        const drain = drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, sleep });
        if (failureLocation === 'network') await drain;
        else await expect(drain).rejects.toThrow(failure);

        const heads = queryClient.invalidateQueries.mock.calls.map(([filters]) => filters.queryKey[0]);
        expect(heads.filter((head) => head === 'searchClimbs')).toHaveLength(1);
        expect(heads.filter((head) => head === 'infiniteSearchClimbs')).toHaveLength(1);
        expect(heads.filter((head) => head === 'favoriteStatus')).toHaveLength(1);
        // A retry recorded before the throwing sleep also reaches the UI.
        expect(heads.includes('localTicks')).toBe(failureLocation === 'sleep');
        expect(mockMarkCompleted).toHaveBeenCalledTimes(1);
        expect(isDraining()).toBe(false);
      },
    );

    it.each(['background', 'sign-out', 'completed-wipe', 'global-purge'] as const)(
      'marks earlier changes stale without reads after %s interrupts a later send',
      async (interruption) => {
        const favorites = [1, 2, 3].map((id) => makeMutation({ id, table_name: 'user_favorites' }));
        mockPeekPending.mockResolvedValueOnce(favorites);
        mockProcessMutation.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
          if (interruption === 'background') setBackgrounded(true);
          else if (interruption === 'global-purge') beginGlobalPurge();
          else {
            setSigningOut(true);
            if (interruption === 'completed-wipe') setSigningOut(false);
          }
        });
        const queryClient = recordingQueryClient();

        await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE);

        expectFavoriteBatch(queryClient, true);
        expect(mockProcessMutation).toHaveBeenCalledTimes(2);
        expect(mockMarkCompleted).toHaveBeenCalledTimes(1);
        expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 1);
        expect(mockRecordFailure).not.toHaveBeenCalled();
        expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      },
    );

    it('rechecks teardown for every filter in a flush', async () => {
      mockPeekPending.mockResolvedValueOnce([makeMutation({ table_name: 'user_favorites' })]);
      const queryClient = recordingQueryClient();
      queryClient.invalidateQueries.mockImplementationOnce(() => setBackgrounded(true));

      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE);

      expect(queryClient.invalidateQueries.mock.calls.map(([filters]) => filters)).toEqual([
        { queryKey: ['searchClimbs'] },
        { queryKey: ['infiniteSearchClimbs'], refetchType: 'none' },
        { queryKey: ['searchClimbsCount'], refetchType: 'none' },
        { queryKey: ['favoriteStatus'], refetchType: 'none' },
        { queryKey: ['smartPlaylist', 'LIKED_CLIMBS'], refetchType: 'none' },
        { queryKey: ['mySmartPlaylistCounts'], refetchType: 'none' },
      ]);
    });

    it('blocks concurrent and reentrant drains through a throwing flush, then releases the latch', async () => {
      mockPeekPending.mockResolvedValueOnce([makeMutation({ table_name: 'user_favorites' })]);
      const queryClient = recordingQueryClient();
      const nestedDrains: Promise<void>[] = [];
      const drainingSnapshots: boolean[] = [];
      const failure = new Error('cache invalidator failed');
      mockProcessMutation.mockImplementationOnce(async () => {
        nestedDrains.push(drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE));
      });
      queryClient.invalidateQueries.mockImplementation(() => {
        drainingSnapshots.push(isDraining());
        nestedDrains.push(drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE));
        if (queryClient.invalidateQueries.mock.calls.length === 1) throw failure;
      });

      await expect(drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE)).rejects.toThrow(failure);
      await Promise.all(nestedDrains);

      expect(drainingSnapshots).toEqual(Array.from({ length: 6 }, () => true));
      expectFavoriteBatch(queryClient);
      expect(mockPeekPending).toHaveBeenCalledTimes(2);
      expect(mockMarkCompleted).toHaveBeenCalledTimes(1);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(isDraining()).toBe(false);
      await drainMutationQueue(mockDb, recordingQueryClient(), mockGraphqlFetch, ONLINE);
      expect(mockPeekPending).toHaveBeenCalledTimes(3);
    });

    it('does not invalidate an empty drain', async () => {
      const queryClient = recordingQueryClient();
      await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, ONLINE);
      expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
      expect(isDraining()).toBe(false);
    });
  });

  it('invalidates correct query keys for boardsesh_ticks', async () => {
    const mutation = makeMutation({ id: 1, table_name: 'boardsesh_ticks' });

    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['logbook'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['userTicks'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'RECOMMENDED_AT_LEVEL'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'PROJECTS'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['mySmartPlaylistCounts'] });
    // A tick landing at a new angle seeds and grades a board_climb_stats row
    // server-side, so the climb list and its result count are stale until they
    // refetch (issue #4798).
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbs'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['infiniteSearchClimbs'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbsCount'] });
  });

  it('invalidates correct query keys for user_favorites', async () => {
    const mutation = makeMutation({ id: 1, table_name: 'user_favorites' });

    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['favoriteStatus'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbs'] });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['searchClimbsCount'] });
  });

  it('does not invalidate queries for unknown tables', async () => {
    const mutation = makeMutation({ id: 1, table_name: 'unknown_table' });

    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it('stops when peekPending returns empty batch', async () => {
    mockPeekPending.mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockProcessMutation).not.toHaveBeenCalled();
  });

  it('resets draining flag even when an unexpected error occurs', async () => {
    const mutation = makeMutation({ id: 1 });

    mockPeekPending.mockResolvedValueOnce([mutation]);
    mockProcessMutation.mockRejectedValueOnce(new Error('crash'));
    mockIsRetryable.mockReturnValue(false);

    mockPeekPending.mockResolvedValueOnce([]);

    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    const newMutation = makeMutation({ id: 2 });
    mockPeekPending.mockResolvedValueOnce([newMutation]).mockResolvedValueOnce([]);
    mockProcessMutation.mockResolvedValueOnce(undefined);

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE });

    expect(mockProcessMutation).toHaveBeenCalledTimes(2);
  });

  // ── I7: in-cycle exponential backoff ──────────────────────────────────

  it('recovers from a transient retryable failure within the same cycle (backoff)', async () => {
    const mutation = makeMutation({ id: 1 });

    // First peek returns the mutation; it fails (retryable). After the backoff
    // sleep, the queue is re-peeked, the same mutation now succeeds, then empty.
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    mockProcessMutation.mockRejectedValueOnce(new Error('transient 503')).mockResolvedValueOnce(undefined);
    mockIsRetryable.mockReturnValue(true);

    const sleep = vi.fn().mockResolvedValue(undefined);
    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, {
      ...ONLINE,
      sleep,
      baseDelayMs: 10,
      maxDelayMs: 100,
    });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(mockRecordFailure).toHaveBeenCalledWith(mockDb, 1, 'transient 503');
    expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 1);
    expect(mockProcessMutation).toHaveBeenCalledTimes(2);
  });

  it('does not sleep when the batch drains cleanly', async () => {
    const mutation = makeMutation({ id: 1 });
    mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
    mockProcessMutation.mockResolvedValueOnce(undefined);

    const sleep = vi.fn().mockResolvedValue(undefined);
    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, { ...ONLINE, sleep });

    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after maxCycleAttempts retryable failures (bounded, no busy-loop)', async () => {
    const mutation = makeMutation({ id: 1, max_retries: 100 });

    // Always returns the same mutation; processMutation always fails (retryable).
    mockPeekPending.mockResolvedValue([mutation]);
    mockProcessMutation.mockRejectedValue(new Error('still down'));
    mockIsRetryable.mockReturnValue(true);

    const sleep = vi.fn().mockResolvedValue(undefined);
    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, {
      ...ONLINE,
      sleep,
      maxCycleAttempts: 3,
      baseDelayMs: 1,
      maxDelayMs: 10,
    });

    // 3 backoff sleeps, then it gives up (the 4th retryable hit breaks the cycle).
    expect(sleep).toHaveBeenCalledTimes(3);
    // processMutation ran once per attempt: initial + 3 retries = 4.
    expect(mockProcessMutation).toHaveBeenCalledTimes(4);
  });

  it('passes growing delays to sleep on successive retryable failures', async () => {
    const mutation = makeMutation({ id: 1, max_retries: 100 });

    mockPeekPending.mockResolvedValue([mutation]);
    mockProcessMutation.mockRejectedValue(new Error('down'));
    mockIsRetryable.mockReturnValue(true);

    // Force jitter to its max so the delay is deterministic per attempt.
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const sleep = vi.fn().mockResolvedValue(undefined);
    const queryClient = createMockQueryClient();

    await drainMutationQueue(mockDb, queryClient, mockGraphqlFetch, {
      ...ONLINE,
      sleep,
      maxCycleAttempts: 4,
      baseDelayMs: 100,
      maxDelayMs: 100_000,
    });

    const delays = sleep.mock.calls.map((call) => call[0] as number);
    // Full-jitter cap doubles each attempt: ~100, ~200, ~400, ~800 (×0.999999, floored).
    expect(delays[0]).toBeLessThan(delays[1]);
    expect(delays[1]).toBeLessThan(delays[2]);
    expect(delays[2]).toBeLessThan(delays[3]);
    expect(delays[0]).toBeGreaterThanOrEqual(99);
    expect(delays[0]).toBeLessThanOrEqual(100);

    randomSpy.mockRestore();
  });

  describe('rate-limit cooldowns', () => {
    const rateLimitError = {
      response: {
        status: 200,
        errors: [{ extensions: { code: 'RATE_LIMITED', status: 429, retryAfterSeconds: 60 } }],
      },
    };
    const advanceSleep = vi.fn(async (milliseconds: number) => {
      vi.setSystemTime(Date.now() + milliseconds);
    });

    beforeEach(() => {
      useRealClassification();
      vi.useFakeTimers({ toFake: ['Date'] });
      mockProcessMutation.mockResolvedValue(undefined);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('honors retryAfterSeconds beyond the backoff cap and then delivers in order', async () => {
      const tick = makeMutation({ retry_count: 9 });
      const nextTick = makeMutation({ id: 2 });
      mockPeekPending
        .mockResolvedValueOnce([tick, nextTick])
        .mockResolvedValueOnce([tick, nextTick])
        .mockResolvedValue([]);
      mockProcessMutation.mockRejectedValueOnce(rateLimitError);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        sleep: advanceSleep,
        maxDelayMs: 10,
      });

      expect(advanceSleep).toHaveBeenCalledWith(60_000);
      expect(mockProcessMutation.mock.calls.map(([mutation]) => mutation.id)).toEqual([1, 1, 2]);
      expect(mockMarkCompleted).toHaveBeenCalledTimes(2);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    });

    it('bounds repeated rate-limit attempts without dead-lettering a valid send', async () => {
      mockPeekPending.mockResolvedValue([makeMutation({ retry_count: 9 })]);
      mockProcessMutation.mockRejectedValue(rateLimitError);
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        sleep: advanceSleep,
        maxCycleAttempts: 2,
        onMutationDeadLettered,
      });

      expect(mockProcessMutation).toHaveBeenCalledTimes(3);
      expect(advanceSleep).toHaveBeenCalledTimes(2);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).not.toHaveBeenCalled();
    });

    it('preserves the server deadline when a new drain follows an exhausted cycle', async () => {
      const tick = makeMutation();
      mockPeekPending.mockResolvedValueOnce([tick]).mockResolvedValueOnce([tick]).mockResolvedValue([]);
      mockProcessMutation.mockRejectedValueOnce(rateLimitError);
      const options = { ...ONLINE, sleep: advanceSleep, maxCycleAttempts: 0 };

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, options);
      vi.setSystemTime(Date.now() + 10_000);
      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, options);

      expect(advanceSleep).toHaveBeenCalledExactlyOnceWith(50_000);
      expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, tick.id);
      expect(mockRecordFailure).not.toHaveBeenCalled();
    });

    it('releases the drain on backgrounding and keeps the cooldown for foregrounding', async () => {
      const tick = makeMutation();
      mockPeekPending.mockResolvedValueOnce([tick]).mockResolvedValueOnce([tick]).mockResolvedValue([]);
      mockProcessMutation.mockRejectedValueOnce(rateLimitError);
      const interruptedSleep = vi.fn(async () => {
        setBackgrounded(true);
        await new Promise<void>(() => {});
      });

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        sleep: interruptedSleep,
      });
      expect(isDraining()).toBe(false);
      expect(mockProcessMutation).toHaveBeenCalledTimes(1);
      setBackgrounded(false);
      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, { ...ONLINE, sleep: advanceSleep });

      expect(advanceSleep).toHaveBeenCalledExactlyOnceWith(60_000);
      expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, tick.id);
    });

    it('releases the drain on sign-out without imposing the old account cooldown', async () => {
      const tick = makeMutation();
      mockPeekPending.mockResolvedValueOnce([tick]).mockResolvedValueOnce([tick]).mockResolvedValue([]);
      mockProcessMutation.mockRejectedValueOnce(rateLimitError);
      const interruptedSleep = vi.fn(async () => {
        setSigningOut(true);
        setSigningOut(false);
        await new Promise<void>(() => {});
      });

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        sleep: interruptedSleep,
      });
      expect(isDraining()).toBe(false);
      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, { ...ONLINE, sleep: advanceSleep });

      expect(advanceSleep).not.toHaveBeenCalled();
      expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, tick.id);
    });
  });

  // Issue #5295: two transport shapes the classifier did not recognise reached
  // the else-branch below `isRetryable` and were dead-lettered as
  // `non_retryable` on attempt 0 of 10 — a logged send, gone. These run against
  // the REAL classifier so the drainer branch, not a mock, is what is pinned.
  describe('transport shapes that used to dead-letter a queued send (issue #5295)', () => {
    it('leaves the row pending when fetch times out (TypeError: Network request timed out)', async () => {
      useRealClassification();
      const mutation = makeMutation({ id: 1 });
      // No trailing empty peek: a network stop ends the cycle, so an unconsumed
      // mockResolvedValueOnce would leak into the next test.
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new TypeError('Network request timed out'));
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockMarkCompleted).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).not.toHaveBeenCalled();
      // One pass: the cycle ends to wait for reconnectivity.
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
    });

    it('leaves the row pending when an edge answers 404 instead of the GraphQL endpoint', async () => {
      useRealClassification();
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(
        Object.assign(new Error('Application not found: POST /graphql'), {
          response: { status: 404, error: '{"code":404,"message":"Application not found"}' },
        }),
      );
      const onMutationDeadLettered = vi.fn();
      const confirmServerAvailability = vi.fn().mockResolvedValue(true);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
        confirmServerAvailability,
      });

      // Same shape as the 503 case: the unavailable branch pre-empts both the
      // health probe and the retry bookkeeping.
      expect(confirmServerAvailability).not.toHaveBeenCalled();
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockMarkCompleted).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).not.toHaveBeenCalled();
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
    });

    it('still dead-letters a real 400 as non_retryable — default-retry did not become retry-everything', async () => {
      useRealClassification();
      const mutation = makeMutation({ id: 3, idempotency_key: 'invalid-tick', retry_count: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(
        Object.assign(new Error('400 Bad Request'), { response: { status: 400 } }),
      );
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(mockMarkDeadLetter).toHaveBeenCalledWith(mockDb, 3, '400 Bad Request');
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'non_retryable', retryCount: 1, status: 400 }),
      );
    });
  });

  // Issue #5960: a setter can hard-delete their spray climb. A favourite or a
  // playlist add queued before that drains into CLIMB_NOT_FOUND on HTTP 200.
  // There is nothing left to star and no Retry can ever succeed, so the row is
  // cleared as delivered rather than parked in the "needs retry" list. A tick
  // keeps dead-lettering: that is a lost logbook entry the climber must see.
  describe('a queued reference to a spray climb its setter deleted (#5960)', () => {
    const climbNotFound = () =>
      Object.assign(new Error('Climb not found'), {
        response: { status: 200, errors: [{ message: 'Climb not found', extensions: { code: 'CLIMB_NOT_FOUND' } }] },
      });

    it.each([
      ['user_favorites', 'fav-key'],
      ['playlist_climbs', 'playlist-key'],
    ])('settles a %s create answered CLIMB_NOT_FOUND as acknowledged, silently', async (tableName, key) => {
      useRealClassification();
      const mutation = makeMutation({ id: 7, table_name: tableName, idempotency_key: key });
      mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(climbNotFound());
      const onMutationDeadLettered = vi.fn();
      const onMutationStatus = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
        onMutationStatus,
      });

      expect(mockMarkCompleted).toHaveBeenCalledWith(mockDb, 7);
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).not.toHaveBeenCalled();
      expect(onMutationStatus).toHaveBeenCalledWith(
        expect.objectContaining({ tableName, idempotencyKey: key, status: 'acknowledged' }),
      );
    });

    it('still dead-letters a tick answered CLIMB_NOT_FOUND', async () => {
      useRealClassification();
      const mutation = makeMutation({ id: 8, table_name: 'boardsesh_ticks', idempotency_key: 'tick-key' });
      mockPeekPending.mockResolvedValueOnce([mutation]).mockResolvedValueOnce([]);
      mockProcessMutation.mockRejectedValueOnce(climbNotFound());
      const onMutationDeadLettered = vi.fn();

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
      });

      expect(mockMarkDeadLetter).toHaveBeenCalledWith(mockDb, 8, 'Climb not found');
      expect(mockMarkCompleted).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).toHaveBeenCalledWith(
        expect.objectContaining({ tableName: 'boardsesh_ticks', reason: 'non_retryable' }),
      );
    });
  });

  // Issue #4862: a backend that is up but whose database is down answers every
  // mutation with a server-side failure. Charging each queued write a strike for
  // that spends the whole outbox's budget on a single outage — and the masked
  // shape (HTTP 200 + extensions.code INTERNAL_SERVER_ERROR) used to spend it
  // all at once, dead-lettering a tick on its first attempt.
  describe('server-side failures during an outage', () => {
    it('ends the cycle without a strike when the server answers 503', async () => {
      const mutation = makeMutation({ id: 1 });
      // No trailing empty peek: the unavailable branch ends the cycle, so an
      // unconsumed mockResolvedValueOnce would leak into the next test.
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('503 Service Unavailable'));
      mockIsServerUnavailableError.mockReturnValue(true);
      mockIsServerFailureSignal.mockReturnValue(true);
      // Retryable too, so this pins the ORDER: the unavailability branch has to
      // pre-empt the retry bookkeeping, not merely coexist with it.
      mockIsRetryable.mockReturnValue(true);
      const onMutationDeadLettered = vi.fn();
      const confirmServerAvailability = vi.fn().mockResolvedValue(true);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        onMutationDeadLettered,
        confirmServerAvailability,
      });

      // Pins the branch ORDER the other way too: an edge verdict ends the
      // cycle before the probe branch is reached, so a 503 never costs a
      // /health/db round trip even though it also reads as a server failure.
      expect(confirmServerAvailability).not.toHaveBeenCalled();
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockMarkCompleted).not.toHaveBeenCalled();
      expect(onMutationDeadLettered).not.toHaveBeenCalled();
      // One pass: a network stop ends the cycle rather than backing off.
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
    });

    it('ends the cycle without a strike when the availability probe says the server is down', async () => {
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('500 Internal Server Error'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      const confirmServerAvailability = vi.fn().mockResolvedValue(false);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        confirmServerAvailability,
      });

      expect(confirmServerAvailability).toHaveBeenCalledTimes(1);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
    });

    it('treats a probe that rejects as "server down": no strike, cycle ends', async () => {
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('503 Service Unavailable'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      // During a real outage the probe is the request MOST likely to fail. It
      // must never escape the catch block and reject the whole drain.
      const confirmServerAvailability = vi.fn().mockRejectedValue(new Error('probe timed out'));

      await expect(
        drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
          ...ONLINE,
          confirmServerAvailability,
        }),
      ).resolves.toBeUndefined();

      expect(confirmServerAvailability).toHaveBeenCalledTimes(1);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      expect(mockMarkCompleted).not.toHaveBeenCalled();
      expect(mockPeekPending).toHaveBeenCalledTimes(1);
    });

    it('reports a rejecting probe through the seam instead of swallowing it', async () => {
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('503 Service Unavailable'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      const probeFailure = new Error('probe timed out');
      const confirmServerAvailability = vi.fn().mockRejectedValue(probeFailure);
      const onServerAvailabilityProbeError = vi.fn(() => {
        // A broken reporter must not change the verdict either.
        throw new Error('reporter exploded');
      });

      await expect(
        drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
          ...ONLINE,
          confirmServerAvailability,
          onServerAvailabilityProbeError,
        }),
      ).resolves.toBeUndefined();

      expect(onServerAvailabilityProbeError).toHaveBeenCalledExactlyOnceWith(probeFailure);
      expect(mockRecordFailure).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    });

    it('never pays for the probe on a non-server failure (a 400 dead-letters as before)', async () => {
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('400 Bad Request'));
      mockIsServerFailureSignal.mockReturnValue(false);
      mockIsRetryable.mockReturnValue(false);
      const confirmServerAvailability = vi.fn().mockResolvedValue(true);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        confirmServerAvailability,
      });

      expect(confirmServerAvailability).not.toHaveBeenCalled();
      expect(mockMarkDeadLetter).toHaveBeenCalledWith(mockDb, 1, '400 Bad Request');
    });

    it('charges the retry as before when the probe says the server is usable', async () => {
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('500 Internal Server Error'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      mockRecordFailure.mockResolvedValueOnce({ status: 'pending', retryCount: 1 });
      const confirmServerAvailability = vi.fn().mockResolvedValue(true);

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        maxCycleAttempts: 0,
        confirmServerAvailability,
      });

      expect(confirmServerAvailability).toHaveBeenCalledTimes(1);
      // One broken resolver behind a healthy server is exactly what the retry
      // budget is for, so the mutation is charged the way it always was.
      expect(mockRecordFailure).toHaveBeenCalledTimes(1);
      expect(mockRecordFailure).toHaveBeenCalledWith(mockDb, 1, '500 Internal Server Error');
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    });

    it('takes the masked HTTP 200 failure as a retryable strike, not an instant dead letter', async () => {
      // The engine's behaviour when the platform wires no probe at all: the
      // masked shape is retryable, so the write keeps the rest of its budget
      // instead of being lost on attempt one.
      const mutation = makeMutation({ id: 1 });
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('Something went wrong on our end. Please try again.'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      mockGetErrorStatus.mockReturnValue(200);
      mockRecordFailure.mockResolvedValueOnce({ status: 'pending', retryCount: 1 });

      await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
        ...ONLINE,
        maxCycleAttempts: 0,
      });

      expect(mockRecordFailure).toHaveBeenCalledTimes(1);
      expect(mockMarkDeadLetter).not.toHaveBeenCalled();
    });

    it('skips the failure bookkeeping when the app backgrounds during the probe', async () => {
      // The probe is another await, so the lifecycle re-check below it has to
      // cover it too — otherwise a SQLite write lands right as iOS suspends.
      const mutation = makeMutation({ id: 1 });
      // Queued once, like the other outage cases: the lifecycle re-check ends
      // the cycle, so a persistent mock would only leak into the next test.
      mockPeekPending.mockResolvedValueOnce([mutation]);
      mockProcessMutation.mockRejectedValueOnce(new Error('500 Internal Server Error'));
      mockIsServerFailureSignal.mockReturnValue(true);
      mockIsRetryable.mockReturnValue(true);
      const confirmServerAvailability = vi.fn(async () => {
        setBackgrounded(true);
        return true;
      });

      try {
        await drainMutationQueue(mockDb, createMockQueryClient(), mockGraphqlFetch, {
          ...ONLINE,
          confirmServerAvailability,
        });

        expect(confirmServerAvailability).toHaveBeenCalledTimes(1);
        expect(mockRecordFailure).not.toHaveBeenCalled();
        expect(mockMarkDeadLetter).not.toHaveBeenCalled();
      } finally {
        setBackgrounded(false);
      }
    });
  });
});
