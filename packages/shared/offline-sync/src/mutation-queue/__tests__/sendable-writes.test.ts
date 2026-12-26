import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { enqueue } from '../queue';
import { ensureMutationQueueTable } from '../schema';
import { hasSendableWrites } from '../sendable-writes';

let db: TestSqliteDb;
beforeEach(async () => {
  db = createTestDatabase();
  await ensureMutationQueueTable(db);
});
afterEach(() => db.close());

const queue = (tableName: string, key: string, dependsOnKey?: string) =>
  enqueue(db, tableName, 'create', { uuid: key }, key, { dependsOnKey });
const refuse = (key: string) =>
  db.runAsync("UPDATE pending_mutations SET status = 'dead_letter' WHERE idempotency_key = ?", [key]);
const has = () => hasSendableWrites(db, ['user_favorites', 'boardsesh_ticks']);

it('counts a write that waits, also behind one that can still be sent, and only of these tables', async () => {
  await queue('board_climbs', 'climb');
  expect(await has()).toBe(false);
  await queue('user_favorites', 'save', 'climb');
  expect(await has()).toBe(true);
});

it('does not count one that was refused, nor one that waits for it, however far away', async () => {
  await queue('board_climbs', 'climb');
  await queue('board_climbs', 'edit', 'climb');
  await queue('user_favorites', 'save', 'edit');
  await queue('boardsesh_ticks', 'tick');
  await refuse('climb');
  await refuse('tick');
  expect(await has()).toBe(false);
  await queue('boardsesh_ticks', 'another');
  expect(await has()).toBe(true);
});
