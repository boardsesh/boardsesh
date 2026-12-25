// Clear list while the outbox is being sent: the real drainer over real SQLite,
// against a slow server. The drainer reads ten writes at a time and goes on with
// its copy, so a save can reach the server after the phone has dropped it.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { CLEAR_CLIMB_LATER } from '@boardsesh/graphql/operations';
import { enqueue, isDraining, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { __resetDrainerStateForTests, createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

type ServerInput = Partial<ClimbLaterSave> & { uuid?: string };

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  write: vi.fn(),
}));
let db: TestSqliteDb;
vi.mock('../../../db', () => ({ getDatabaseHandle: () => db }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 0,
  getAuthToken: async () => 'token',
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../jwt-user-id', () => ({ userIdFromJwt: () => 'viewer' }));
vi.mock('../../connectivity/connectivity-store', () => ({
  confirmBackendAvailability: async () => true,
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
  refreshDeviceState: vi.fn(),
  subscribeConnectivity: () => () => {},
}));
vi.mock('../../release-context', () => ({ readMobileReleaseContext: () => ({}) }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({ request: mocks.clear }),
  getOfflineSyncHttpClient: () => ({ request: mocks.write }),
}));
vi.mock('../../../offline/outbox-store', () => ({ notifyOutboxChanged: vi.fn() }));
vi.mock('../../../offline/mirror-written-tick', () => ({ acknowledgeTickWrite: vi.fn() }));

import { scheduleDrain } from '../../../hooks/use-offline-mutations';
import { offlineWriteFetch } from '../../../offline/offline-write-transport';
import { getClimbLaterClearState } from '../climb-later-clear-state';
import {
  CLEAR_WAIT_LIMIT_MS,
  clearClimbLater,
  putOnClimbLater,
  startClimbLaterSession,
  takeOffClimbLater,
  toggleClimbLater,
} from '../climb-later-session';

/** What one write takes on the slow server. */
let writeMs: number;
/** The saves the server holds, and everything it was sent, in order. */
let onServer: Map<string, string>;
let received: { name: string; input: ServerInput }[];
let queryClient: QueryClient;
let end: () => void;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const namesOf = (count: number) => Array.from({ length: count }, (_, index) => `climb-${index + 1}`);
const ticksReceived = () => received.filter(({ name }) => name === 'SaveTick');
const waiting = () =>
  db.getAllAsync<{ table_name: string }>("SELECT table_name FROM pending_mutations WHERE status = 'pending'");
const sendOutbox = () => scheduleDrain(db, queryClient, offlineWriteFetch);

async function saveOffline(climbUuid: string) {
  const tap = toggleClimbLater({ boardType: 'kilter', climbUuid, angle: 40 }, 'list');
  await expect(tap?.saved).resolves.toBe(true);
}
const tickOffline = (uuid: string) =>
  enqueue(db, 'boardsesh_ticks', 'create', { climbUuid: uuid, boardType: 'kilter', angle: 40, status: 'send' }, uuid);

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 10) });
  onlineManager.setOnline(false);
  writeMs = 300;
  onServer = new Map();
  received = [];
  mocks.write.mockReset().mockImplementation(async (query: string, { input }: { input: ServerInput }) => {
    await wait(writeMs);
    const name = /mutation (\w+)/.exec(query)?.[1] ?? '';
    received.push({ name, input });
    if (name === 'AddClimbLater') {
      onServer.set(input.climbUuid ?? '', input.savedAt ?? '');
    } else if (name === 'RemoveClimbLater') {
      onServer.delete(input.climbUuid ?? '');
    }
    return {};
  });
  mocks.clear.mockReset().mockImplementation(async (query: string, { savedBefore }: { savedBefore: string }) => {
    expect(query).toBe(CLEAR_CLIMB_LATER);
    await wait(50);
    for (const [climbUuid, savedAt] of onServer) {
      if (savedAt <= savedBefore) {
        onServer.delete(climbUuid);
      }
    }
    return { clearClimbLater: 1 };
  });
  __resetDrainerStateForTests();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  queryClient = new QueryClient();
  end = startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => true });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(async () => {
  end();
  onlineManager.setOnline(true);
  await vi.advanceTimersByTimeAsync(60_000);
  vi.useRealTimers();
  db.close();
  __resetDrainerStateForTests();
});

/** Back online: the outbox starts, and Clear is confirmed while the first write is under way. */
async function clearWhileSending() {
  onlineManager.setOnline(true);
  sendOutbox();
  await vi.advanceTimersByTimeAsync(writeMs / 2);
  expect(isDraining()).toBe(true);
  return clearClimbLater();
}

describe('Clear list while saves are being sent', () => {
  it.each([2, 5, 10])('leaves none of a backlog of %i on the server', async (backlog) => {
    for (const climbUuid of namesOf(backlog)) {
      await saveOffline(climbUuid);
    }
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(backlog * writeMs + 1_000);
    await expect(cleared).resolves.toBe('cleared');
    // They did go out: the phone's own clear cannot stop a batch that was read.
    expect(received.map(({ input }) => input.climbUuid)).toEqual(namesOf(backlog));
    expect(onServer).toEqual(new Map());
    expect(await waiting()).toEqual([]);
    expect(getClimbLaterClearState()).toBe('idle');
  });

  it('says it is not done when the sending outlasts the limit, and a second try finishes it', async () => {
    writeMs = 4_000;
    for (const climbUuid of namesOf(10)) {
      await saveOffline(climbUuid);
    }
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(writeMs / 2 + CLEAR_WAIT_LIMIT_MS + 500);
    await expect(cleared).resolves.toBe('unfinished');
    expect(getClimbLaterClearState()).toBe('unfinished');
    expect(isDraining()).toBe(true);

    // Nothing is waiting on the phone any more, yet the same batch still runs.
    const again = clearClimbLater();
    let hasAnswered = false;
    void again.then(() => (hasAnswered = true));
    await vi.advanceTimersByTimeAsync(CLEAR_WAIT_LIMIT_MS);
    expect(hasAnswered).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(again).resolves.toBe('unfinished');

    const last = clearClimbLater();
    await vi.advanceTimersByTimeAsync(CLEAR_WAIT_LIMIT_MS);
    await expect(last).resolves.toBe('cleared');
    expect(received).toHaveLength(10);
    expect(onServer).toEqual(new Map());
    expect(getClimbLaterClearState()).toBe('idle');
  });

  it('still knows it is not done after a try that failed, so the next one waits too', async () => {
    writeMs = 4_000;
    for (const climbUuid of namesOf(10)) {
      await saveOffline(climbUuid);
    }
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(writeMs / 2 + CLEAR_WAIT_LIMIT_MS + 500);
    await expect(cleared).resolves.toBe('unfinished');

    mocks.clear.mockRejectedValueOnce(new Error('no signal'));
    await expect(clearClimbLater()).rejects.toThrow('no signal');
    expect(isDraining()).toBe(true);
    expect(getClimbLaterClearState()).toBe('unfinished');

    const last = clearClimbLater();
    await vi.advanceTimersByTimeAsync(CLEAR_WAIT_LIMIT_MS + 1_000);
    await expect(last).resolves.toBe('unfinished');
  });

  it('sends the ticks of the same batch, and those behind it, as it does without a clear', async () => {
    const queueBoth = async () => {
      for (const index of [1, 2, 3, 4, 5, 6, 7]) {
        await saveOffline(`climb-${index}`);
        await tickOffline(`tick-${index}`);
      }
    };
    await queueBoth();
    onlineManager.setOnline(true);
    sendOutbox();
    await vi.advanceTimersByTimeAsync(20_000);
    const withoutClear = ticksReceived();
    expect(withoutClear).toHaveLength(7);

    received = [];
    onServer.clear();
    onlineManager.setOnline(false);
    climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
    await queueBoth();
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(cleared).resolves.toBe('cleared');
    expect(ticksReceived()).toEqual(withoutClear);
    expect(await waiting()).toEqual([]);
    expect(onServer).toEqual(new Map());
  });

  it('does not wait for a drain that carries no save', async () => {
    writeMs = 10_000;
    await tickOffline('tick-1');
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(cleared).resolves.toBe('cleared');
    expect(isDraining()).toBe(true);
    expect(mocks.clear).toHaveBeenCalledOnce();
  });

  it('keeps a climb that was saved while it ran', async () => {
    await saveOffline('climb-1');
    await saveOffline('climb-2');
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(writeMs / 2 + 100);
    await saveOffline('since');
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(cleared).resolves.toBe('cleared');
    expect([...onServer.keys()]).toEqual(['since']);
  });

  it('refuses an Undo while it runs, which would be lost to the last clear, and takes one after it', async () => {
    await saveOffline('climb-1');
    await saveOffline('climb-2');
    const taken = takeOffClimbLater({ boardType: 'kilter', climbUuid: 'climb-1' }, 'list');
    await taken?.tap.saved;
    const cleared = clearWhileSending();
    await vi.advanceTimersByTimeAsync(writeMs / 2 + 100);
    expect(getClimbLaterClearState()).toBe('running');
    expect(putOnClimbLater(taken!.removed, 'list')).toBeNull();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(cleared).resolves.toBe('cleared');

    await putOnClimbLater(taken!.removed, 'list')?.saved;
    await vi.advanceTimersByTimeAsync(5_000);
    expect([...onServer.keys()]).toEqual(['climb-1']);
  });
});
