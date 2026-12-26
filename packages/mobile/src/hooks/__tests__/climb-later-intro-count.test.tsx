// @vitest-environment jsdom
//
// The number in the Climb later introduction (#6002), from the server through the
// pull, SQLite, the loader and the store, as the app puts them together. It has to be
// the number of rows on the list, and still be that a moment later.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { markUserDataComplete, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { __resetDrainerStateForTests, createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

let db: TestSqliteDb;
const mocks = vi.hoisted(() => ({ request: vi.fn(), offlineDownloads: true }));
vi.mock('../../db', () => ({
  getDatabaseHandle: () => db,
  isSchemaReady: () => true,
  subscribeSchemaReady: () => () => {},
}));
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('../../providers/feature-flags-provider', () => ({
  useOfflineDownloadsEnabled: () => mocks.offlineDownloads,
}));
vi.mock('../use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'viewer', isLoading: false }) }));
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
vi.mock('../use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));

import { isClimbLaterCountSettled } from '../../lib/climb-later/climb-later-count-settled';
import { climbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { pullSync } from '../../offline/offline-sync-adapter';
import { resetSyncStatus, setSyncProgress } from '../../sync/sync-status';
import { useClimbLaterLoader } from '../use-climb-later-loader';
import { createServer, EARLIER } from './climb-later-test-server';

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
/** What the sheet would say if it opened now. */
const said = () =>
  climbLaterIntroContent(
    climbLaterStore.getStatus(),
    climbLaterStore.getCount(),
    isClimbLaterCountSettled(client, 'viewer'),
  );
/** Past the moment the store gets to take an answer. */
const aMoment = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));
const pull = (server: ReturnType<typeof createServer>) =>
  pullSync(db, client, server.fetchGraphql, { onProgress: setSyncProgress });

/** The phone as the app before this one left it: hearts, no links between duplicates, all pulled. */
async function phoneFromBefore(hearts: readonly (readonly [climbUuid: string, angle: number])[]) {
  await db.execAsync(`ALTER TABLE user_favorites DROP COLUMN canonical_climb_uuid;
    ALTER TABLE user_favorites DROP COLUMN is_own_write;`);
  await db.runAsync(
    `INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at)
     SELECT 'kilter', json_extract(value, '$[0]'), json_extract(value, '$[1]'), 'viewer', ?, ? FROM json_each(?)`,
    [EARLIER, EARLIER, JSON.stringify(hearts)],
  );
  await markUserDataComplete(db);
  await runMigrations(db);
}

beforeEach(async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.request.mockReset().mockRejectedValue(new Error('not asked for'));
  mocks.offlineDownloads = true;
  __resetDrainerStateForTests();
  resetSyncStatus();
  climbLaterStore.reset();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
});
afterEach(() => {
  client.clear();
  db.close();
});

it('waits for the second pull, which takes off a duplicate and a heart the server never had', async () => {
  const server = createServer();
  server.favorites.set('one', { angle: 40, createdAt: EARLIER });
  server.favorites.set('one-again', { angle: 40, createdAt: EARLIER, canonical: 'one' });
  server.favorites.set('sent', { angle: 40, createdAt: EARLIER });
  server.setTicks([
    {
      uuid: 'tick',
      user_id: 'viewer',
      board_type: 'kilter',
      climb_uuid: 'sent',
      angle: 40,
      status: 'send',
      climbed_at: EARLIER,
      created_at: EARLIER,
      updated_at: EARLIER,
    },
  ]);
  await phoneFromBefore([
    ['one', 40],
    ['one', 20],
    ['one-again', 40],
    ['sent', 40],
    ['never-sent', 40],
  ]);
  renderHook(useClimbLaterLoader, { wrapper });
  await waitFor(() => expect(climbLaterStore.getStatus()).toBe('ready'));
  // The list is there, and too long by two.
  expect(climbLaterStore.getCount()).toBe(4);
  await aMoment();
  expect(said()).toEqual({ kind: 'unknown' });

  await act(() => pull(server));
  await waitFor(() => expect(said()).toEqual({ kind: 'counted', climbs: 2 }));
  expect(climbLaterStore.getSentCount()).toBe(1);
  // Not while it is being read again.
  void client.invalidateQueries({ queryKey: ['localTicks'] });
  expect(said()).toEqual({ kind: 'unknown' });
  await act(() => pull(server));
  await waitFor(() => expect(said()).toEqual({ kind: 'counted', climbs: 2 }));
});

it('never says a number on the way, with thousands of saves', async () => {
  const hearts = Array.from({ length: 5200 }, (_, index) => [`climb-${index}`, 40] as const);
  const server = createServer();
  // Every tenth is a duplicate of the one before it.
  hearts.forEach(([climbUuid, angle], index) =>
    server.favorites.set(climbUuid, {
      angle,
      createdAt: EARLIER,
      ...(index % 10 === 9 ? { canonical: `climb-${index - 1}` } : null),
    }),
  );
  await phoneFromBefore(hearts);
  renderHook(useClimbLaterLoader, { wrapper });
  await waitFor(() => expect(climbLaterStore.getCount()).toBe(5200));
  const numbers = new Set<number>();
  const look = () => {
    const content = said();
    if (content.kind === 'counted') {
      numbers.add(content.climbs);
    }
  };
  look();
  const stopLooking = climbLaterStore.subscribe(look);
  const stopReading = client.getQueryCache().subscribe(look);
  await act(() => pull(server));
  await waitFor(() => {
    look();
    expect(numbers.size).toBeGreaterThan(0);
  });
  stopLooking();
  stopReading();
  expect([...numbers]).toEqual([4680]);
});

it.each([
  ['a phone that has not finished its first sync', true],
  ['an app without a database', false],
])("gives the server's number at once on %s", async (_who, offlineDownloads) => {
  mocks.offlineDownloads = offlineDownloads;
  const entry = { boardType: 'kilter', angle: 40, savedAt: EARLIER, isSent: false };
  mocks.request.mockResolvedValue({
    myClimbLater: [
      { ...entry, climbUuid: 'one', savedUuids: ['one', 'one-again'] },
      { ...entry, climbUuid: 'two', savedUuids: ['two'], isSent: true },
    ],
  });
  renderHook(useClimbLaterLoader, { wrapper });
  await waitFor(() => expect(said()).toEqual({ kind: 'counted', climbs: 2 }));
});

it('gives no number with no signal, when nobody can say that it is right', async () => {
  await phoneFromBefore([['one', 40]]);
  renderHook(useClimbLaterLoader, { wrapper });
  await waitFor(() => expect(climbLaterStore.getStatus()).toBe('ready'));
  await aMoment();
  expect(said()).toEqual({ kind: 'unknown' });
});
