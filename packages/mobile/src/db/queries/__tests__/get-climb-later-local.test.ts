import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLocalUserId,
  enqueue,
  markUserDataComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { readClimbLaterLocal, withPhoneClimbLaterWrites } from '../get-climb-later-local';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';
const T3 = '2026-12-01T12:00:00.000Z';

let db: TestSqliteDb;

const setCoverage = (mode: string) =>
  db.runAsync("INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('checkpoint:climb-later-mode', ?)", [mode]);
const insertSave = (climbUuid: string, savedAt = T1, userId: string | null = 'viewer') =>
  db.runAsync(
    `INSERT INTO user_climb_later (board_type, climb_uuid, angle, saved_at, user_id) VALUES ('kilter', ?, 40, ?, ?)`,
    [climbUuid, savedAt, userId],
  );
const insertTick = (climbUuid: string, climbedAt: string, { status = 'send', boardType = 'kilter', angle = 40 } = {}) =>
  db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at)
     VALUES (?, 'viewer', ?, ?, ?, ?, ?, ?)`,
    [`${climbUuid}-${climbedAt}-${status}`, boardType, climbUuid, angle, status, climbedAt, climbedAt],
  );
/** What the drainer does with a write the server refuses for good. */
const setQueuedAside = () => db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
const read = async (viewerId = 'viewer') =>
  (await readClimbLaterLocal(db, viewerId))?.saves.map(({ climbUuid, savedAt }) => `${climbUuid}@${savedAt}`).sort() ??
  null;

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  await markUserDataComplete(db);
  await setCoverage('read');
});
afterEach(() => db.close());

describe('when the phone cannot answer', () => {
  it('says so instead of an empty list', async () => {
    await insertSave('one');
    // A phone from before the table: its other user data was complete long ago.
    await db.runAsync("DELETE FROM sync_meta WHERE key = 'checkpoint:climb-later-mode'");
    expect(await read()).toBeNull();
    await setCoverage('off');
    expect(await read()).toBeNull();
    await setCoverage('read');
    expect(await read('someone-else')).toBeNull();
    expect(await read()).toEqual([`one@${T1}`]);
  });

  it.each([0, 1])('gives up when the climber signs out while it is reading, with %i saved', async (saveCount) => {
    if (saveCount > 0) {
      await insertSave('one');
    }
    const getAllAsync = db.getAllAsync.bind(db);
    vi.spyOn(db, 'getAllAsync').mockImplementationOnce(async (sql, params) => {
      const rows = await getAllAsync(sql, params);
      await clearLocalUserId(db);
      return rows as never;
    });
    expect(await read()).toBeNull();
  });
});

describe('the open list', () => {
  it('leaves out what was sent since, at any angle, and keeps tries and older sends', async () => {
    for (const climbUuid of ['sent', 'tried', 'sent-before', 'other-board']) {
      await insertSave(climbUuid, T2);
    }
    await insertTick('sent', T3, { status: 'flash', angle: 25 });
    await insertTick('tried', T3, { status: 'attempt' });
    await insertTick('sent-before', T1);
    await insertTick('other-board', T3, { boardType: 'tension' });
    expect(await read()).toEqual([`other-board@${T2}`, `sent-before@${T2}`, `tried@${T2}`]);
    expect((await readClimbLaterLocal(db, 'viewer'))?.sent.map(({ climbUuid }) => climbUuid)).toEqual(['sent']);
  });

  it('reads no ticks for a climber who has saved nothing', async () => {
    const lists = vi.spyOn(db, 'getAllAsync');
    expect(await readClimbLaterLocal(db, 'viewer')).toEqual({ saves: [], sent: [] });
    expect(lists.mock.calls.some(([sql]) => sql.includes('boardsesh_ticks'))).toBe(false);
  });

  it('takes a climb and its duplicate off for a send on either row', async () => {
    await insertSave('one');
    await insertSave('one-old');
    await db.runAsync("UPDATE user_climb_later SET canonical_climb_uuid = 'one' WHERE climb_uuid = 'one-old'");
    await insertTick('one-old', T2);
    expect(await read()).toEqual([]);
  });

  it('puts a climb back when its send is deleted', async () => {
    await insertSave('one');
    await insertTick('one', T2);
    expect(await read()).toEqual([]);
    await db.runAsync('DELETE FROM boardsesh_ticks');
    expect(await read()).toEqual([`one@${T1}`]);
  });

  it('counts taps still waiting, and those set aside, over the pulled rows', async () => {
    await insertSave('taken-off');
    await insertSave('saved-since', T2);
    const tap = (operation: 'create' | 'delete', climbUuid: string, savedAt: string) =>
      enqueue(
        db,
        'user_climb_later',
        operation,
        { boardType: 'kilter', climbUuid, savedAt },
        `${operation}-${climbUuid}`,
      );
    await tap('create', 'added', T2);
    await setQueuedAside();
    await tap('delete', 'taken-off', T1);
    await tap('delete', 'saved-since', T1);
    expect(await read()).toEqual([`added@${T2}`, `saved-since@${T2}`]);
  });

  it('keeps a save from a phone whose clock is years behind, though every send is later than it', async () => {
    const wrongTime = '1970-01-02T00:00:00.000Z';
    await insertSave('one', wrongTime);
    await insertTick('one', T1);
    expect(await read()).toEqual([`one@${wrongTime}`]);
    // Pulled back with the server's time, the rule applies again.
    await db.runAsync('UPDATE user_climb_later SET saved_at = ?', [T2]);
    expect(await read()).toEqual([`one@${T2}`]);
    await insertTick('one', T3);
    expect(await read()).toEqual([]);
  });

  it('reads 5,000 saves and as many ticks in the same few statements', async () => {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      for (let index = 0; index < 5000; index += 1) {
        await transaction.runAsync(
          `INSERT INTO user_climb_later (board_type, climb_uuid, saved_at, user_id) VALUES ('kilter', ?, ?, 'viewer')`,
          [`climb-${index}`, T1],
        );
        await transaction.runAsync(
          `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at)
           VALUES (?, 'viewer', 'kilter', ?, 40, ?, ?)`,
          [`tick-${index}`, `climb-${index}`, index % 2 ? 'send' : 'attempt', T2],
        );
      }
    });
    const lists = vi.spyOn(db, 'getAllAsync');
    const singles = vi.spyOn(db, 'getFirstAsync');
    expect(await read()).toHaveLength(2500);
    expect(lists).toHaveBeenCalledTimes(3);
    expect(singles.mock.calls.length).toBeLessThan(12);
  });
});

describe('the server’s list, before the phone’s own is complete', () => {
  const entry = (climbUuid: string, savedAt: string) => ({
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    isMirror: false,
    savedAt,
  });
  const queue = (operation: 'create' | 'delete', climbUuid: string, savedAt?: string) =>
    enqueue(
      db,
      'user_climb_later',
      operation,
      { boardType: 'kilter', climbUuid, savedAt },
      `${operation}-${climbUuid}`,
    );
  const withWrites = async (...entries: ReturnType<typeof entry>[]) =>
    (await withPhoneClimbLaterWrites(db, 'viewer', entries)).map(({ climbUuid, savedAt }) => `${climbUuid}@${savedAt}`);

  it('leaves out a duplicate that is waiting to be taken off, listed under the climb the server shows', async () => {
    await queue('delete', 'one-old', T1);
    expect(await withWrites(entry('one', T1), entry('two', T2))).toEqual([`two@${T2}`]);
  });

  it('counts writes without a time, from a clock years behind, as the latest', async () => {
    await queue('create', 'new');
    await queue('create', 'known');
    await queue('delete', 'taken-off');
    expect(await withWrites(entry('known', T1), entry('taken-off', T2))).toEqual([
      `known@${T1}`,
      'new@1970-01-01T00:00:00.000Z',
    ]);
  });
});
