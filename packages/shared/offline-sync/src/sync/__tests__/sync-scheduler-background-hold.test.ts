import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runMigrations } from '../../db/migrations';
import { setBackgroundHold } from '../../mutation-queue/background-guard';
import { __resetDrainerStateForTests, setBackgrounded } from '../../mutation-queue/drainer';
import { ensureMutationQueueTable } from '../../mutation-queue/schema';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { stampLocalUserId } from '../local-user-owner';
import { __resetSyncSchedulerStateForTests, startSyncScheduler } from '../sync-scheduler';

const scopeKey = 'kilter:1:5';
let database: TestSqliteDb;
let stop: () => void;
const drain = vi.fn(async () => {});

beforeEach(async () => {
  vi.useFakeTimers();
  drain.mockClear();
  database = createTestDatabase();
  await runMigrations(database);
  await ensureMutationQueueTable(database);
  await stampLocalUserId(database, 'climber');
  // No viewer, so the owner check refuses every cycle and each ends as interrupted.
  stop = startSyncScheduler(
    database,
    { invalidateQueries: vi.fn() },
    vi.fn(),
    () => [scopeKey],
    drain,
    { subscribeForeground: () => () => {}, subscribeConnectivity: () => () => {} },
    { requireOwnedDatabase: true, isOnline: () => true },
  );
  await vi.advanceTimersByTimeAsync(0);
});

afterEach(() => {
  stop();
  __resetSyncSchedulerStateForTests();
  __resetDrainerStateForTests();
  database.close();
  vi.useRealTimers();
});

it.each([
  ['wakes an interrupted download that is held', [scopeKey], 2],
  ['leaves one the hold does not cover for the next foreground', ['tension:11:8'], 1],
])('%s', async (_label, heldScopeKeys, cycles) => {
  setBackgroundHold(new Set(heldScopeKeys));
  setBackgrounded(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(drain).toHaveBeenCalledTimes(cycles);
});
