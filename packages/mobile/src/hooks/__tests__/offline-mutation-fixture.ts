// Exercises the offline write primitives + follow hooks end-to-end against the
// REAL v1 DDL (via node:sqlite) so a column rename in schema.ts that breaks an
// INSERT/DELETE fails here.
//
// Runs in the default node environment (node:sqlite is node-only and can't be
// bundled for jsdom). The tick/favorite primitives are plain async functions (no
// React surface); the follow hooks' only React surface is useCallback (returns
// the callback unchanged) and useQueryClient (returns a query client), both
// mocked so the hook factory can be invoked outside a render tree.

import { vi, beforeEach, afterEach } from 'vitest';
import { runMigrations, type GraphQLFetch } from '@boardsesh/offline-sync';
import { createTestDatabase, __resetDrainerStateForTests, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { setWriteFault } from '../../offline/dev/write-fault-injection';
import type { QueryClient } from '@tanstack/react-query';

// useCallback → identity; useQueryClient → stub. Only the follow hooks use them.
const invalidateQueries = vi.fn();
// The adapter reads the persisted download-trigger attribution (issue #4316),
// which pulls the settings store — and its native MMKV entry breaks the test
// bundler's scan. Same in-memory stand-in as remove-offline-board.test.ts.
const mockSettingsStorage = new Map<string, string>();
vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString: (key: string) => mockSettingsStorage.get(key),
    set: (key: string, value: string) => void mockSettingsStorage.set(key, value),
    remove: (key: string) => void mockSettingsStorage.delete(key),
    clearAll: () => mockSettingsStorage.clear(),
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});

vi.mock('react', () => ({
  useCallback: <T>(callback: T) => callback,
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries }) as unknown as QueryClient,
  onlineManager: { isOnline: () => true },
}));

// The drain now routes through the mobile adapter, which binds AppState/NetInfo
// at module load — stub both so this suite keeps running in the node env.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: () => () => {} },
}));
// Secure-store I/O belongs to the adapter's own tests, not these SQLite write checks.
vi.mock('../../lib/auth-store', () => ({
  getAuthToken: async () => null,
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));

// The reporter itself is unit-tested in offline/__tests__/outbox-telemetry.test.ts;
// here we prove the write primitives feed it the right enqueue outcome.
const reportEnqueueSuppressedMock = vi.hoisted(() => vi.fn());
const reportEnqueueRevivedMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/outbox-telemetry', () => ({
  reportEnqueueSuppressed: reportEnqueueSuppressedMock,
  reportEnqueueRevived: reportEnqueueRevivedMock,
}));

// The retry ladder emits one analytics event per contended write; the event's
// own shape is covered in offline/__tests__/local-write-telemetry.test.ts.
vi.mock('../../lib/analytics', () => ({ track: vi.fn() }));

// The live outbox gauge (issue #4862). Stubbed here for two reasons: the real
// module pulls React + AppState into this node-env suite, and the assertion that
// matters is only that every committed write announces itself — the store's own
// read policy is covered in offline/__tests__/outbox-store.test.ts.
const notifyOutboxChangedMock = vi.hoisted(() => vi.fn());
vi.mock('../../offline/outbox-store', () => ({ notifyOutboxChanged: notifyOutboxChangedMock }));

type Row = Record<string, unknown>;

// Never-resolving fetch: the follow hooks' post-write drain parks at the first
// network call and never mutates the queue, keeping pending-row assertions stable.
const parkedGraphqlFetch = (() => new Promise<never>(() => {})) as unknown as GraphQLFetch;

// node:sqlite serializes, so genuine SQLITE_BUSY is unreachable in this suite.
// Wrapping the handle so the first N transactions throw the real driver message
// is what lets the ladder's behaviour be asserted against the REAL DDL: the
// recovering attempt still runs the actual SQL.
function withFailingTransactions(base: TestSqliteDb, failures: number, message: string): TestSqliteDb {
  let remaining = failures;
  return new Proxy(base, {
    get(target, property) {
      if (property === 'withExclusiveTransactionAsync') {
        return async (task: (txn: unknown) => Promise<void>) => {
          if (remaining > 0) {
            remaining -= 1;
            throw new Error(message);
          }
          return target.withExclusiveTransactionAsync(task as never);
        };
      }
      const value = Reflect.get(target, property) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const LOCK_MESSAGE = 'Error code 5: database is locked';
const DISK_MESSAGE = 'database or disk is full';

let db: TestSqliteDb;

beforeEach(async () => {
  invalidateQueries.mockClear();
  reportEnqueueSuppressedMock.mockClear();
  notifyOutboxChangedMock.mockClear();
  reportEnqueueRevivedMock.mockClear();
  __resetDrainerStateForTests();
  db = createTestDatabase();
  await runMigrations(db);
});

afterEach(() => {
  vi.useRealTimers();
  setWriteFault('off', 0);
  db.close();
  __resetDrainerStateForTests();
});

export {
  db,
  DISK_MESSAGE,
  LOCK_MESSAGE,
  notifyOutboxChangedMock,
  parkedGraphqlFetch,
  reportEnqueueRevivedMock,
  reportEnqueueSuppressedMock,
  withFailingTransactions,
  type Row,
};
