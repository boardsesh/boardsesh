// Climbs › Collection › Climb later: the rows and the count follow a tap that only
// reached this phone, and what a clear takes off. Real SQLite, no signal for a tap.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InfiniteQueryObserver, onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
let db: TestSqliteDb;
vi.mock('../../../db', () => ({ getDatabaseHandle: () => db }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../offline/outbox-store', () => ({ notifyOutboxChanged: vi.fn() }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { clearClimbLater, planClimbLaterClear } from '../climb-later-clear';
import { putOnClimbLater, startClimbLaterSession, takeOffClimbLater, toggleClimbLater } from '../climb-later-session';

const climb = (climbUuid: string) => ({ boardType: 'kilter', climbUuid, angle: 40 });
const SAVED_ONLY = { boardName: 'kilter', onlyFavorited: true };
const EVERY_CLIMB = { boardName: 'kilter' };
let queryClient: QueryClient;
let stops: (() => void)[];
/** How often each search was read. */
const reads = { rows: 0, count: 0, page: 0, everyClimb: 0 };

const readSaved = async () =>
  (await db.getAllAsync<{ uuid: string }>('SELECT climb_uuid AS uuid FROM user_favorites ORDER BY climb_uuid')).map(
    ({ uuid }) => uuid,
  );
const rows = () => queryClient.getQueryData<{ pages: string[][] }>(['infiniteSearchClimbs', SAVED_ONLY])?.pages.flat();
const page = () => queryClient.getQueryData<string[]>(['searchClimbs', SAVED_ONLY]);
const count = () => queryClient.getQueryData<number>(['searchClimbsCount', SAVED_ONLY]);
const expectShown = (uuids: string[]) =>
  vi.waitFor(() =>
    expect({ rows: rows(), page: page(), count: count() }).toEqual({
      rows: uuids,
      page: uuids,
      count: uuids.length,
    }),
  );

beforeEach(async () => {
  onlineManager.setOnline(false);
  mocks.request.mockReset().mockRejectedValue(new Error('Network request failed'));
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'always', staleTime: Infinity } },
  });
  stops = [startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => true })];
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
  await toggleClimbLater(climb('one'), 'list')?.saved;
  await toggleClimbLater(climb('two'), 'list')?.saved;
  await db.runAsync('DELETE FROM pending_mutations');

  Object.assign(reads, { rows: 0, count: 0, page: 0, everyClimb: 0 });
  const infinite = (input: object, name: 'rows' | 'everyClimb') =>
    new InfiniteQueryObserver(queryClient, {
      queryKey: ['infiniteSearchClimbs', input],
      queryFn: () => {
        reads[name] += 1;
        return readSaved();
      },
      initialPageParam: 0,
      getNextPageParam: () => null,
    }).subscribe(() => {});
  stops.push(
    infinite(SAVED_ONLY, 'rows'),
    infinite(EVERY_CLIMB, 'everyClimb'),
    new QueryObserver(queryClient, {
      queryKey: ['searchClimbs', SAVED_ONLY],
      queryFn: () => {
        reads.page += 1;
        return readSaved();
      },
    }).subscribe(() => {}),
    new QueryObserver(queryClient, {
      queryKey: ['searchClimbsCount', SAVED_ONLY],
      queryFn: async () => {
        reads.count += 1;
        return (await readSaved()).length;
      },
    }).subscribe(() => {}),
  );
  await expectShown(['one', 'two']);
});
afterEach(() => {
  stops.reverse().forEach((stop) => stop());
  queryClient.clear();
  onlineManager.setOnline(true);
  db.close();
});

describe('a tap with no signal', () => {
  it('adds the climb, and reads no other search again', async () => {
    await toggleClimbLater(climb('three'), 'climb_menu')?.saved;
    await expectShown(['one', 'three', 'two']);
    expect(reads).toEqual({ rows: 2, count: 2, page: 2, everyClimb: 1 });
  });

  it('takes the climb off, and Undo brings it back', async () => {
    const takenOff = takeOffClimbLater(climb('one'), 'climb_menu');
    await takenOff?.tap.saved;
    await expectShown(['two']);
    await putOnClimbLater(takenOff!.removed, 'climb_menu')?.saved;
    await expectShown(['one', 'two']);
    expect(reads.everyClimb).toBe(1);
  });
});

it.each([
  ['Remove sent climbs', 'SENT', ['one'], ['two']],
  ['Clear list', 'ALL', ['one', 'two'], []],
] as const)('follows %s', async (_name, scope, gone, left) => {
  onlineManager.setOnline(true);
  mocks.request.mockImplementation(async (query: unknown) =>
    String(query).includes('climbLaterClearPreview')
      ? { climbLaterClearPreview: { climbCount: 2, sentCount: 1, savedBefore: '2026-12-01T10:00:00.000000Z' } }
      : {
          clearClimbLaterList: {
            removed: gone.map((climbUuid) => ({ boardType: 'kilter', climbUuid, savedUuids: [climbUuid] })),
          },
        },
  );
  const plan = await planClimbLaterClear();
  if (!plan || plan === 'syncing') {
    throw new Error('no plan');
  }
  await expect(clearClimbLater(plan, scope)).resolves.toBe(gone.length);
  await expectShown([...left]);
});
