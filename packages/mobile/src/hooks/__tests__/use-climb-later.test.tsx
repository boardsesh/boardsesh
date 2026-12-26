// @vitest-environment jsdom
//
// The whole phone half of Climb later (#6002): button, store, SQLite, outbox and
// pull, against a small server that follows the same rules as the real one.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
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
vi.mock('../use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));

import { drainMutationQueue, pullSync } from '../../offline/offline-sync-adapter';
import { localClimbLaterQueryKey, myClimbLaterQueryKey } from '../../lib/climb-later/climb-later-query-keys';
import { removeFavoriteLocal } from '../favorite-offline-writes';
import { useClimbLater } from '../use-climb-later';
import { useClimbLaterLoader } from '../use-climb-later-loader';

const CLIMB = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: false };
/** The same climb as a favourite's write names it, and as `myClimbLater` answers. */
const FAVORITE = { boardName: 'kilter', climbUuid: 'one', angle: 40 };
const EARLIER = '2026-12-01T10:00:00.000Z';
const LATER = '2026-12-02T10:00:00.000Z';
const ENTRY = {
  boardType: 'kilter',
  climbUuid: 'one',
  angle: 40,
  savedAt: EARLIER,
  isSent: false,
  savedUuids: ['one'],
};
const UNKNOWN = (field: string) =>
  Object.assign(new Error('rejected'), {
    response: { status: 400, errors: [{ message: `Cannot query field "${field}" on type "Query".` }] },
  });

type Favorite = { angle: number; createdAt: string; canonical?: string };

/** Another phone and this one share it. It keeps one favourite per climb and dates each itself. */
function createServer() {
  const favorites = new Map<string, Favorite>();
  const deletions: { tableName: string; recordId: string; deletedAt: string }[] = [];
  let ticks: Record<string, unknown>[] = [];
  let revision = 0;
  const remove = (climbUuid: string) => {
    const favorite = favorites.get(climbUuid);
    if (favorite && favorites.delete(climbUuid)) {
      const recordId = `kilter:${climbUuid}:${favorite.angle}`;
      deletions.push({ tableName: 'user_favorites', recordId, deletedAt: LATER });
    }
  };
  const fetchGraphql = (async (query: string, variables: { input?: typeof FAVORITE } = {}) => {
    const { input } = variables;
    if (query.includes('addFavorite') && input) {
      if (!favorites.has(input.climbUuid)) {
        favorites.set(input.climbUuid, { angle: input.angle, createdAt: LATER });
      }
      return {};
    }
    if (query.includes('removeFavorite') && input) {
      const canonical = favorites.get(input.climbUuid)?.canonical ?? input.climbUuid;
      [...favorites].filter(([uuid, row]) => (row.canonical ?? uuid) === canonical).forEach(([uuid]) => remove(uuid));
      return {};
    }
    revision += 1;
    const cursor = { updatedAt: EARLIER, syncSeq: String(revision) };
    if (query.includes('syncDeletions')) {
      return { syncDeletions: { deletions, cursor, hasMore: false } };
    }
    const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
    const pages: Record<string, Record<string, unknown>[]> = {
      syncTicks: ticks,
      syncFavorites: [...favorites].map(([climbUuid, { angle, createdAt, canonical }]) => ({
        board_name: 'kilter',
        climb_uuid: climbUuid,
        angle,
        user_id: 'viewer',
        created_at: createdAt,
        updated_at: createdAt,
        canonical_climb_uuid: canonical ?? climbUuid,
      })),
    };
    return { [queryName]: { documents: pages[queryName] ?? [], cursor, hasMore: false } };
  }) as unknown as GraphQLFetch;
  return { favorites, remove, fetchGraphql, setTicks: (next: Record<string, unknown>[]) => (ticks = next) };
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
const sentCount = () => climbLaterStore.getSentCount();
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
  it('saves, marks the climb when it is sent, and agrees with the server after a sync', async () => {
    const server = createServer();
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isReady).toBe(true));

    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    expect(result.current).toMatchObject({ isSaved: true, savedAngle: 40 });
    expect(sentCount()).toBe(0);

    // A send at another angle, written to this phone only.
    const tick = { uuid: 'tick', user_id: 'viewer', board_type: 'kilter', climb_uuid: 'one', angle: 25 };
    await db.runAsync(
      `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at)
       VALUES ('tick', 'viewer', 'kilter', 'one', 25, 'send', ?, ?)`,
      [LATER, LATER],
    );
    await act(() => client.invalidateQueries({ queryKey: ['localTicks', 'climbLater'] }));
    await waitFor(() => expect(sentCount()).toBe(1));
    expect(result.current.isSaved).toBe(true);

    server.setTicks([{ ...tick, status: 'send', climbed_at: LATER, created_at: LATER, updated_at: LATER }]);
    await sync(server);
    expect(server.favorites.has('one')).toBe(true);
    expect(result.current).toMatchObject({ isReady: true, isSaved: true });
    expect(sentCount()).toBe(1);
    // Not one request for the list, from the first pull to the last.
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('marks a climb that was sent years ago the moment it is saved', async () => {
    await pullSync(db, client, createServer().fetchGraphql);
    await db.runAsync(
      `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at)
       VALUES ('tick', 'viewer', 'kilter', 'one', 40, 'flash', '2019-01-01T00:00:00.000Z')`,
    );
    const { result } = render();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    await waitFor(() => expect(sentCount()).toBe(1));
  });
});

describe('two phones', () => {
  const startSaved = async () => {
    const server = createServer();
    server.favorites.set('one', { angle: 20, createdAt: EARLIER });
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
    return { server, result };
  };

  it('that both save a climb, at two angles, end with one favourite', async () => {
    const server = createServer();
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isReady).toBe(true));
    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    server.favorites.set('one', { angle: 20, createdAt: EARLIER });
    await sync(server);
    await sync(server);
    expect([...server.favorites.values()]).toEqual([{ angle: 20, createdAt: EARLIER }]);
    expect(await db.getAllAsync('SELECT angle FROM user_favorites')).toEqual([{ angle: 20 }]);
    await waitFor(() => expect(result.current).toMatchObject({ isSaved: true, savedAngle: 20 }));
  });

  it('go by the write that reaches the server last: a removal made here with no signal', async () => {
    const { server, result } = await startSaved();
    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    expect(result.current.isSaved).toBe(false);
    await sync(server);
    expect(server.favorites.size).toBe(0);
    expect(result.current.isSaved).toBe(false);
  });

  it('take a climb off here when it went on the other', async () => {
    const { server, result } = await startSaved();
    server.remove('one');
    await sync(server);
    await waitFor(() => expect(result.current.isSaved).toBe(false));
  });
});

describe('before the first pull has finished', () => {
  it('asks the server, and a tick does not ask it again', async () => {
    mocks.request.mockResolvedValue({ myClimbLater: [ENTRY] });
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
    expect(mocks.request).toHaveBeenCalledOnce();

    await act(() => client.invalidateQueries({ queryKey: ['localTicks'] }));
    act(() => climbLaterStore.noteTick(CLIMB, { status: 'send' }));
    expect([result.current.isSaved, sentCount()]).toEqual([true, 1]);
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it('lays the taps still waiting over the answer', async () => {
    await enqueue(db, 'user_favorites', 'create', FAVORITE, 'tap');
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));
  });
});

describe('a climb saved under a duplicate’s uuid', () => {
  it('comes off with the climb when both were saved, here and on the server', async () => {
    const server = createServer();
    server.favorites.set('one', { angle: 40, createdAt: EARLIER });
    server.favorites.set('one-old', { angle: 40, createdAt: LATER, canonical: 'one' });
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));

    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    expect(climbLaterStore.getSaves()).toEqual([]);
    // A page from before the removal brings neither back, nor does reading SQLite again.
    await act(() => pullSync(db, client, server.fetchGraphql));
    expect(climbLaterStore.getSaves()).toEqual([]);
    await sync(server);
    expect(server.favorites.size).toBe(0);
    expect(climbLaterStore.getSaves()).toEqual([]);
  });

  // The server answers with the climb it shows, and the uuids of the rows it stored.
  const shown = { ...ENTRY, climbUuid: 'canonical', savedUuids: ['one'] };

  it.each([
    ['on its own row', CLIMB],
    ['on the climb the server shows', { ...CLIMB, climbUuid: 'canonical' }],
  ])('reads as saved %s, and stays off once it was taken off there', async (_where, climb) => {
    mocks.request.mockResolvedValue({ myClimbLater: [shown] });
    const { result } = render(climb);
    await waitFor(() => expect(result.current.isSaved).toBe(true));
    expect(climbLaterStore.getSave(shown)?.climbUuid).toBe('one');

    await act(async () => {
      await result.current.toggle('player')?.saved;
    });
    expect(climbLaterStore.getSaves()).toEqual([]);
    // The server has not heard of the removal yet and still lists the climb.
    await act(() => client.invalidateQueries({ queryKey: myClimbLaterQueryKey('viewer') }));
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(climbLaterStore.getSaves()).toEqual([]);
  });
});

describe('a server that is not deployed yet', () => {
  // It has the favourites, their sync, `addFavorite` and `removeFavorite`, and
  // nothing that names a duplicate or a list of saves.
  const oldServer = () => {
    const server = createServer();
    const fetchGraphql = (async (query: string, variables: object) => {
      const answer = (await server.fetchGraphql(query, variables as never)) as Record<string, unknown>;
      const favorites = answer.syncFavorites as { documents: Record<string, unknown>[] } | undefined;
      favorites?.documents.forEach((row) => delete row.canonical_climb_uuid);
      return answer;
    }) as unknown as GraphQLFetch;
    return { ...server, fetchGraphql };
  };

  it('is enough for the whole list on a phone that has pulled: no request it would refuse', async () => {
    mocks.request.mockRejectedValue(UNKNOWN('myClimbLater'));
    const server = oldServer();
    server.favorites.set('one', { angle: 40, createdAt: EARLIER });
    await pullSync(db, client, server.fetchGraphql);
    const { result } = render();
    await waitFor(() => expect(result.current).toMatchObject({ isReady: true, isSaved: true }));
    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    await sync(server);
    expect(server.favorites.size).toBe(0);
    await act(async () => {
      await result.current.toggle('list')?.saved;
    });
    await sync(server);
    expect([...server.favorites.keys()]).toEqual(['one']);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  // The two later fields: a server with the store before favourites answers `myClimbLater` with other climbs.
  it.each(['myClimbLater', 'isSent', 'savedUuids'])(
    'offers nothing where only the server can say, until the first pull: no %s',
    async (field) => {
      mocks.request.mockRejectedValue(UNKNOWN(field));
      const { result } = render();
      await waitFor(() => expect(climbLaterStore.getStatus()).toBe('unsupported'));
      expect(result.current.isReady).toBe(false);
      expect(result.current.toggle('player')).toBeNull();
      expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);

      await sync(createServer());
      await waitFor(() => expect(result.current.isReady).toBe(true));
    },
  );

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
    server.favorites.set('one', { angle: 40, createdAt: EARLIER });
    await pullSync(db, client, server.fetchGraphql);
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.isSaved).toBe(true));

    await enqueue(db, 'user_favorites', 'create', { ...FAVORITE, climbUuid: 'waiting' }, 'tap');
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
  server.favorites.set('one', { angle: 40, createdAt: EARLIER });
  await pullSync(db, client, server.fetchGraphql);
  const { result, rerender } = render();
  await waitFor(() => expect(result.current.isSaved).toBe(true));

  // The keychain did not answer for a moment, and the climb was taken off meanwhile.
  mocks.auth = { isAuthenticated: false, isLoading: false };
  rerender();
  await removeFavoriteLocal(db, FAVORITE);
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
  mocks.request.mockResolvedValue({ myClimbLater: [ENTRY] });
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
  server.favorites.set('one', { angle: 40, createdAt: EARLIER });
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
