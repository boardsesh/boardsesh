// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import type { BoardAdapter } from '@boardsesh/board-react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { OFFLINE_LOCAL_WRITE_BUDGET_MS, beginGlobalPurge, WriteQueueTimeoutError } from '@boardsesh/offline-sync';
import { answered } from '../../lib/graphql/__tests__/helpers/failing-server';
import {
  credential,
  drainMutationQueueMock,
  enqueueTickOutboxOnlyMock,
  isOnlineMock,
  offlineSyncRequestMock,
  renderBoardAdapter,
  reportHandledErrorMock,
  snapshotSourceMock,
  syncCollaboratorMocks,
  trackMock,
  triggerSyncMock,
  writeTickLocalMock,
} from './board-adapter-fixture';

// Issue #4315. A local write that throws used to drop the send outright:
// saveTickOffline returned null, useSaveTick fell through to a direct network
// save, and offline that save failed. Now the catch tries the outbox row alone,
// so the send still reaches the server on the next drain — and every exit emits
// exactly one event saying which of the two happened.
describe('BoardAdapterWrapper tick degrade + telemetry', () => {
  function makeVariables() {
    return { input: { boardType: 'kilter', climbUuid: 'climb-1', angle: 40 } } as unknown as Parameters<
      NonNullable<BoardAdapter['saveTickOffline']>
    >[0];
  }

  async function saveTick(variables = makeVariables(), queryClient = { invalidateQueries: vi.fn() }) {
    const adapter = renderBoardAdapter({ downloadsEnabled: true });
    const executeHttp = vi.fn();
    const savedTick = await adapter.saveTickOffline?.(variables, {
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
        throw new WriteQueueTimeoutError();
      });
      const { savedTick } = await saveTick();
      expect(savedTick).toBeNull();
      expect(trackMock).toHaveBeenCalledWith(
        SHARED_EVENTS.OfflineTickLocalWriteFailed,
        expect.objectContaining({ lockSource: 'writer_timeout', isLockError: true, outcome: 'fell_through' }),
      );
      expect(reportHandledErrorMock).toHaveBeenCalledWith(
        expect.any(WriteQueueTimeoutError),
        expect.objectContaining({ tags: expect.objectContaining({ lock_source: 'writer_timeout' }) }),
      );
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
      lockSource: 'sqlite',
      wasOffline: true,
      error: expect.any(String),
      outcome: 'queued',
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['localTicks', 'climb-1', 'kilter', 'opinion'],
    });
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
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climbLater'] });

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

  it('sends neither a request nor the words of the server to analytics', async () => {
    // Longer than the text we send, so the request itself would be cut off.
    writeTickLocalMock.mockRejectedValue(await answered([{ message: `Kim ${'said so '.repeat(40)}` }]));
    await saveTick();
    expect(trackMock).toHaveBeenCalledWith(
      SHARED_EVENTS.OfflineTickLocalWriteFailed,
      expect.objectContaining({ error: 'GraphQL ReportClimber failed: status 200' }),
    );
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
    if (fallbackError) {
      enqueueTickOutboxOnlyMock.mockRejectedValue(fallbackError);
    }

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
          lock_source: expectedIsLockError ? 'sqlite' : 'none',
          outcome: 'queued',
        },
      }),
    );
    expect(trackMock).toHaveBeenCalledWith(SHARED_EVENTS.OfflineTickLocalWriteFailed, {
      isLockError: expectedIsLockError,
      lockSource: expectedIsLockError ? 'sqlite' : null,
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
