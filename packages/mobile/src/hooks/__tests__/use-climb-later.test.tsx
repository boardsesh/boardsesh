// @vitest-environment jsdom
//
// The whole phone half of Climb later (#6002): button, store, SQLite, outbox and
// pull, against a small server that follows the same rules as the real one.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { enqueue, runMigrations, stampLocalUserId, type GraphQLFetch } from '@boardsesh/offline-sync';
import { __resetDrainerStateForTests, createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

const mocks = vi.hoisted(() => ({
  auth: { isAuthenticated: true, isLoading: false },
  userId: 'viewer' as string | undefined,
  offline: true,
  request: vi.fn(),
}));
let db: TestSqliteDb;
const database = vi.hoisted(() => ({ isOpen: true, listeners: new Set<() => void>() }));
vi.mock('../../db', () => ({
  getDatabaseHandle: () => (database.isOpen ? db : null),
  isSchemaReady: () => database.isOpen,
  subscribeSchemaReady: (listener: () => void) => {
    database.listeners.add(listener);
    return () => database.listeners.delete(listener);
  },
}));
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => mocks.auth }));
vi.mock('../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => mocks.offline }));
vi.mock('../use-current-user-id', () => ({ useStoredUserId: () => ({ userId: mocks.userId, isLoading: false }) }));
vi.mock('../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
// What the sync adapter reaches for: a phone in the foreground, online, signed in.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 0,
  getAuthToken: async () => 'token',
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../lib/jwt-user-id', () => ({ userIdFromJwt: () => 'viewer' }));
vi.mock('../../lib/connectivity/connectivity-store', () => ({
  confirmBackendAvailability: async () => true,
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
  refreshDeviceState: vi.fn(),
  subscribeConnectivity: () => () => {},
}));
vi.mock('../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
vi.mock('../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../offline/outbox-store', () => ({ notifyOutboxChanged: vi.fn() }));
vi.mock('../../offline/local-write-telemetry', () => ({ localWriteRetryOptions: () => ({}) }));
vi.mock('../../offline/offline-write-context', () => ({
  enqueueMeasuredMutation: enqueue,
  cancelMeasuredMutations: async (txn: TestSqliteDb, sql: string, params: string[]) => {
    await txn.runAsync(sql, params);
  },
}));
vi.mock('../use-offline-mutations', () => ({
  scheduleDrain: vi.fn(),
  newEnqueueOutcome: () => ({ result: null }),
  reportEnqueueOutcome: vi.fn(),
}));

import { drainMutationQueue, pullSync } from '../../offline/offline-sync-adapter';
import { useClimbLater, useClimbLaterHeldCount } from '../use-climb-later';
import { localClimbLaterQueryKey, myClimbLaterQueryKey, useClimbLaterLoader } from '../use-climb-later-loader';
import { addClimbLaterLocal } from '../climb-later-offline-writes';

const CLIMB = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: true };
const EARLIER = '2026-12-01T10:00:00.000Z';
const LATER = '2099-12-01T10:00:00.000Z';
const UNKNOWN = (field: string) =>
  Object.assign(new Error('rejected'), {
    response: { status: 400, errors: [{ message: `Cannot query field "${field}" on type "Query".` }] },
  });

/** Another phone and this one share it. `known: false` is a server from before Climb later. */
function createServer({ known = true } = {}) {
  const saves = new Map<string, ClimbLaterSave>();
  let ticks: Record<string, unknown>[] = [];
  let revision = 0;
  const fetchGraphql = (async (query: string, variables: { input?: ClimbLaterSave } = {}) => {
    const { input } = variables;
    if (query.includes('addClimbLater') && input) {
      const current = saves.get(input.climbUuid);
      if (!current || input.savedAt > current.savedAt) {
        saves.set(input.climbUuid, input);
      }
      return {};
    }
    if (query.includes('removeClimbLater') && input) {
      if ((saves.get(input.climbUuid)?.savedAt ?? LATER) <= input.savedAt) {
        saves.delete(input.climbUuid);
      }
      return {};
    }
    revision += 1;
    const cursor = { updatedAt: EARLIER, syncSeq: String(revision) };
    if (query.includes('syncDeletions')) {
      return { syncDeletions: { deletions: [], cursor, hasMore: false } };
    }
    const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
    if (queryName === 'syncClimbLater' && !known) {
      throw UNKNOWN('syncClimbLater');
    }
    const pages: Record<string, Record<string, unknown>[]> = {
      syncTicks: ticks,
      syncClimbLater: [...saves.values()].map((save) => ({
        board_type: save.boardType,
        climb_uuid: save.climbUuid,
        angle: save.angle,
        is_mirror: save.isMirror,
        saved_at: save.savedAt,
        user_id: 'viewer',
        created_at: save.savedAt,
        updated_at: save.savedAt,
        canonical_climb_uuid: save.canonicalUuid ?? null,
      })),
    };
    return { [queryName]: { documents: pages[queryName] ?? [], cursor, hasMore: false } };
  }) as unknown as GraphQLFetch;
  return { saves, fetchGraphql, setTicks: (next: Record<string, unknown>[]) => (ticks = next) };
}

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const render = (climb: typeof CLIMB | null = CLIMB) =>
  renderHook(
    () => {
      useClimbLaterLoader();
      return useClimbLater(climb);
    },
    { wrapper },
  );
const sync = (server: ReturnType<typeof createServer>) =>
  act(async () => {
    await drainMutationQueue(db, client, server.fetchGraphql);
    await pullSync(db, client, server.fetchGraphql);
  });

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.auth = { isAuthenticated: true, isLoading: false };
  mocks.userId = 'viewer';
  mocks.offline = true;
  database.isOpen = true;
  mocks.request.mockReset().mockResolvedValue({ myClimbLater: [] });
  __resetDrainerStateForTests();
  climbLaterStore.reset();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
});
afterEach(() => {
  client.clear();
  db.close();
});

describe('without a signal', () => {
  it('saves, takes the climb off when it is sent, and agrees with the server after a sync', async () => {
    const server = createServer();
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isReady).toBe(true));

    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    expect(result.current).toMatchObject({ isSaved: true, savedAngle: 40, isMirror: true });

    // A send at another angle, written to this phone only.
    const tick = { uuid: 'tick', user_id: 'viewer', board_type: 'kilter', climb_uuid: 'one', angle: 25 };
    await db.runAsync(
      `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at)
       VALUES ('tick', 'viewer', 'kilter', 'one', 25, 'send', ?, ?)`,
      [LATER, LATER],
    );
    await act(() => client.invalidateQueries({ queryKey: ['localTicks', 'climbLater'] }));
    await waitFor(() => expect(result.current.isSaved).toBe(false));

    server.setTicks([{ ...tick, status: 'send', climbed_at: LATER, created_at: LATER, updated_at: LATER }]);
    await sync(server);
    expect(server.saves.has('one')).toBe(true);
    expect(result.current).toMatchObject({ isReady: true, isSaved: false });
    // Off the list, and still held: Clear list has something to do.
    expect(renderHook(() => useClimbLaterHeldCount()).result.current).toBe(1);
    // Not one request for the list, from the first pull to the last.
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('keeps a save made on another phone when an older removal goes out after it', async () => {
    const server = createServer();
    server.saves.set('one', { ...CLIMB, savedAt: EARLIER });
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));

    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    expect(result.current.isSaved).toBe(false);
    server.saves.set('one', { ...CLIMB, angle: 25, savedAt: LATER });
    await sync(server);

    expect(server.saves.get('one')?.savedAt).toBe(LATER);
    await waitFor(() => expect(result.current).toMatchObject({ isSaved: true, savedAngle: 25 }));
  });
});

describe('before the first pull has finished', () => {
  it('asks the server, and a tick does not ask it again', async () => {
    mocks.request.mockResolvedValue({ myClimbLater: [{ ...CLIMB, savedAt: EARLIER }] });
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
    expect(mocks.request).toHaveBeenCalledOnce();

    await act(() => client.invalidateQueries({ queryKey: ['localTicks'] }));
    act(() => climbLaterStore.noteTick(CLIMB, { status: 'send', climbedAt: LATER, createdAt: null }));
    expect(result.current.isSaved).toBe(false);
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it('lays the taps still waiting over the answer', async () => {
    await enqueue(db, 'user_climb_later', 'create', { ...CLIMB, savedAt: EARLIER }, 'tap');
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
  });
});

describe('a climb saved under a duplicate’s uuid', () => {
  // The server answers with the climb it shows, not with the uuid it was sent.
  const shown = { ...CLIMB, climbUuid: 'canonical', savedAt: EARLIER };

  it('comes off with the climb when both were saved, here and on the server', async () => {
    const server = createServer();
    server.saves.set('one', { ...CLIMB, savedAt: EARLIER });
    const duplicate = { ...CLIMB, climbUuid: 'one-old', canonicalUuid: 'one', savedAt: '2026-12-01T11:00:00.000Z' };
    server.saves.set('one-old', duplicate);
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));

    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    expect(climbLaterStore.getSaves()).toEqual([]);
    // A page from before the removal brings neither back, nor does reading SQLite again.
    await act(() => pullSync(db, client, server.fetchGraphql));
    expect(result.current.isSaved).toBe(false);
    expect(climbLaterStore.getSaves()).toEqual([]);
    await sync(server);
    expect(server.saves.size).toBe(0);
    expect(climbLaterStore.getSaves()).toEqual([]);
  });

  it('still reads as saved on its own row, and comes off there by the time of its save', async () => {
    await addClimbLaterLocal(db, 'viewer', { ...CLIMB, savedAt: EARLIER });
    // Delivered: the outbox is empty and only the row says what was tapped.
    await db.runAsync('DELETE FROM pending_mutations');
    mocks.request.mockResolvedValue({ myClimbLater: [shown] });
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
    expect(climbLaterStore.getSave(shown)?.climbUuid).toBe('one');

    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    expect(result.current.isSaved).toBe(false);
    expect(climbLaterStore.getSaves()).toEqual([]);
    const [queued] = await db.getAllAsync<{ operation: string; payload: string }>('SELECT * FROM pending_mutations');
    expect(queued.operation).toBe('delete');
    expect(JSON.parse(queued.payload)).toEqual({ boardType: 'kilter', climbUuid: 'one', savedAt: EARLIER });

    // The server has not heard of the removal yet and still lists the climb.
    await act(() => client.invalidateQueries({ queryKey: myClimbLaterQueryKey('viewer') }));
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(climbLaterStore.getSaves()).toEqual([]);
  });

  it('does so with no local database too, for as long as the app is open', async () => {
    mocks.offline = false;
    const { result } = render();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    const savedAt = climbLaterStore.getSave(CLIMB)?.savedAt;
    mocks.request.mockResolvedValue({ myClimbLater: [{ ...shown, savedAt }] });
    await act(() => client.invalidateQueries({ queryKey: myClimbLaterQueryKey('viewer') }));
    await waitFor(() => expect(climbLaterStore.getSave(shown)).toBeDefined());
    expect(result.current.isSaved).toBe(true);
  });
});

describe('a server without Climb later', () => {
  it('never becomes ready, until it is upgraded', async () => {
    mocks.request.mockRejectedValue(UNKNOWN('myClimbLater'));
    await pullSync(db, client, createServer({ known: false }).fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(climbLaterStore.getStatus()).toBe('unsupported'));
    expect(result.current.isReady).toBe(false);
    expect(result.current.toggle('player')).toBeNull();
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);

    await sync(createServer());
    await waitFor(() => expect(result.current.isReady).toBe(true));
  });

  it('is not what a lost connection looks like: that one keeps loading', async () => {
    mocks.request.mockRejectedValue(new Error('Network request failed'));
    const { result } = render();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    expect(climbLaterStore.getStatus()).toBe('loading');
    expect(result.current.isReady).toBe(false);
  });
});

describe('the account', () => {
  it('leaves nothing on the button after signing out or switching', async () => {
    const server = createServer();
    server.saves.set('one', { ...CLIMB, savedAt: EARLIER });
    await pullSync(db, client, server.fetchGraphql);
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));

    await enqueue(db, 'user_climb_later', 'create', { ...CLIMB, climbUuid: 'waiting', savedAt: EARLIER }, 'tap');
    mocks.auth = { isAuthenticated: false, isLoading: false };
    rerender();
    expect(result.current).toMatchObject({ isSaved: false, isReady: false });
    expect(result.current.toggle('player')).toBeNull();

    // The next climber, on a phone whose database was not wiped: ask the server.
    mocks.auth = { isAuthenticated: true, isLoading: false };
    mocks.userId = 'someone-else';
    rerender();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(climbLaterStore.getSaves()).toEqual([]);
    expect(mocks.request).toHaveBeenCalledOnce();
  });
});

it('reads the list again when the same account comes back', async () => {
  const server = createServer();
  server.saves.set('one', { ...CLIMB, savedAt: EARLIER });
  await pullSync(db, client, server.fetchGraphql);
  const { result, rerender } = render();
  await waitFor(() => expect(result.current.isSaved).toBe(true));

  // The keychain did not answer for a moment, and the climb was taken off meanwhile.
  mocks.auth = { isAuthenticated: false, isLoading: false };
  rerender();
  await db.runAsync('DELETE FROM user_climb_later');
  mocks.auth = { isAuthenticated: true, isLoading: false };
  const savedOnReturn = vi.fn();
  const stop = climbLaterStore.subscribe(() => savedOnReturn(climbLaterStore.getSaves().length));
  rerender();
  await waitFor(() => expect(result.current.isReady).toBe(true));
  stop();
  expect(result.current.isSaved).toBe(false);
  expect(savedOnReturn).not.toHaveBeenCalledWith(1);
});

it('asks the server again when the same account comes back without a local list', async () => {
  mocks.offline = false;
  mocks.request.mockResolvedValue({ myClimbLater: [{ ...CLIMB, savedAt: EARLIER }] });
  const { result, rerender } = render();
  await waitFor(() => expect(result.current.isSaved).toBe(true));
  mocks.auth = { isAuthenticated: false, isLoading: false };
  rerender();
  mocks.request.mockResolvedValue({ myClimbLater: [] });
  mocks.auth = { isAuthenticated: true, isLoading: false };
  rerender();
  await waitFor(() => expect(result.current.isReady).toBe(true));
  expect(result.current.isSaved).toBe(false);
  expect(mocks.request).toHaveBeenCalledTimes(2);
});

it('reads the phone again once its database opens, with no signal', async () => {
  const server = createServer();
  server.saves.set('one', { ...CLIMB, savedAt: EARLIER });
  await pullSync(db, client, server.fetchGraphql);
  mocks.request.mockRejectedValue(new Error('Network request failed'));
  database.isOpen = false;
  const { result, unmount } = render();
  await waitFor(() => expect(mocks.request).toHaveBeenCalled());
  expect(result.current.isReady).toBe(false);

  database.isOpen = true;
  act(() => database.listeners.forEach((listener) => listener()));
  await waitFor(() => expect(result.current).toMatchObject({ isReady: true, isSaved: true }));
  unmount();
  expect(database.listeners.size).toBe(0);
});

it('has nothing to show or do for a surface with no climb yet', async () => {
  const { result } = render(null);
  await waitFor(() => expect(climbLaterStore.getStatus()).toBe('ready'));
  expect(result.current).toMatchObject({ isSaved: false, isReady: false, savedAngle: null });
  expect(result.current.toggle('player')).toBeNull();
});

it('renders a row again for its own climb only', async () => {
  mocks.request.mockResolvedValue({ myClimbLater: [] });
  render();
  await waitFor(() => expect(climbLaterStore.getStatus()).toBe('ready'));
  const renders = vi.fn();
  renderHook(() => {
    renders();
    return useClimbLater(CLIMB);
  });
  renders.mockClear();
  act(() => void climbLaterStore.beginToggle({ boardType: 'kilter', climbUuid: 'two' }, undefined));
  const other = { ...CLIMB, climbUuid: 'two', savedAt: EARLIER };
  act(() => void climbLaterStore.beginToggle(other, other));
  expect(renders).not.toHaveBeenCalled();
  act(() => void climbLaterStore.beginToggle(CLIMB, { ...CLIMB, savedAt: EARLIER }));
  expect(renders).toHaveBeenCalledOnce();
});

it('keeps the local list where every tick write already refreshes', () => {
  expect(localClimbLaterQueryKey('viewer')[0]).toBe('localTicks');
});
