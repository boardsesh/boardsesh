// What only the phone does. What it shares with the server's list, the sent mark
// included, is in climb-later-server-cases.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClimbLaterStore } from '@boardsesh/climb-actions';
import {
  clearLocalUserId,
  enqueue,
  markUserDataComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { readClimbLaterLocal, withPhoneFavoriteWrites } from '../get-climb-later-local';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';

let db: TestSqliteDb;

type Row = { savedAt?: string; angle?: number; userId?: string | null; canonical?: string | null };
const insertSave = (climbUuid: string, { savedAt = T1, angle = 40, userId = 'viewer', canonical = null }: Row = {}) =>
  db.runAsync(
    `INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at, user_id, canonical_climb_uuid)
     VALUES ('kilter', ?, ?, ?, ?, ?, ?)`,
    [climbUuid, angle, savedAt, savedAt, userId, canonical],
  );
const insertSend = (climbUuid: string) =>
  db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, created_at)
     VALUES (?, 'viewer', 'kilter', ?, 40, 'send', ?, ?)`,
    [`tick-${climbUuid}`, climbUuid, T2, T2],
  );
const read = async (viewerId = 'viewer') =>
  (await readClimbLaterLocal(db, viewerId))?.map(({ climbUuid, isSent }) => climbUuid + (isSent ? ' sent' : '')) ??
  null;

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  await markUserDataComplete(db);
});
afterEach(() => db.close());

describe('when the phone cannot answer', () => {
  it('says so instead of an empty list', async () => {
    await insertSave('one');
    expect(await read('someone-else')).toBeNull();
    expect(await read()).toEqual(['one']);
    // The favourites have not all been pulled yet.
    await db.runAsync("DELETE FROM sync_meta WHERE key LIKE 'checkpoint:%'");
    expect(await read()).toBeNull();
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

describe('the list on this phone', () => {
  it('reads no ticks for a climber who has saved nothing', async () => {
    const lists = vi.spyOn(db, 'getAllAsync');
    expect(await read()).toEqual([]);
    expect(lists.mock.calls.some(([sql]) => sql.includes('boardsesh_ticks'))).toBe(false);
  });

  it('has a tap the moment it is written, from before anybody signed in too', async () => {
    await insertSave('mine');
    await insertSave('unowned', { userId: null });
    expect((await read())?.sort()).toEqual(['mine', 'unowned']);
  });

  it('marks a duplicate for a send this phone logged on the other row, before any pull', async () => {
    await insertSave('one');
    await insertSave('one-old', { canonical: 'one' });
    await insertSend('one-old');
    expect((await read())?.sort()).toEqual(['one sent', 'one-old sent']);
  });

  it('counts a duplicate saved here once, beside the server’s own row for it at another angle', async () => {
    await insertSave('one');
    await insertSave('one-old', { canonical: 'one' });
    // The newest row, and the only one without the link: it waits to be sent.
    await insertSave('one-old', { angle: 25, savedAt: T2 });
    await insertSend('one');
    const store = new ClimbLaterStore();
    store.replaceAll((await readClimbLaterLocal(db, 'viewer'))!, store.getWriteStamp());
    expect([store.getCount(), store.getSentCount()]).toEqual([1, 1]);
    expect(store.getSave({ boardType: 'kilter', climbUuid: 'one-old' })).toMatchObject({ angle: 25, isSent: true });
  });

  it('leaves out a climb its board withdrew, and keeps one it has no copy of', async () => {
    // The server sends a withdrawn climb with everything that describes it cleared.
    for (const [uuid, isListed, frames] of [
      ['here', 1, 'p1r12'],
      ['withdrawn', 0, null],
    ]) {
      await db.runAsync(
        `INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_hidden, is_boardsesh_authored, frames)
         VALUES (?, 'quantum', 1, '', ?, ?, 0, ?)`,
        [uuid, isListed, isListed === 1 ? 0 : 1, frames],
      );
    }
    for (const climbUuid of ['here', 'withdrawn', 'not-downloaded']) {
      await insertSave(climbUuid);
    }
    await db.runAsync("UPDATE user_favorites SET board_name = 'quantum'");
    expect((await read())?.sort()).toEqual(['here', 'not-downloaded']);
  });

  it('reads 5,000 saves and as many ticks in the same two statements', async () => {
    await db.withExclusiveTransactionAsync(async (transaction) => {
      for (let index = 0; index < 5000; index += 1) {
        await transaction.runAsync(
          `INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at, user_id)
           VALUES ('kilter', ?, 40, ?, ?, 'viewer')`,
          [`climb-${index}`, T1, T1],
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
    const saves = await readClimbLaterLocal(db, 'viewer');
    expect([saves?.length, saves?.filter(({ isSent }) => isSent).length]).toEqual([5000, 2500]);
    expect(lists).toHaveBeenCalledTimes(2);
    expect(singles.mock.calls.length).toBeLessThan(12);
  });
});

describe('the server’s list, with the taps this phone has not sent yet', () => {
  const entry = (climbUuid: string, savedUuids = [climbUuid]) => ({
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    savedAt: T1,
    isSent: false,
    savedUuids,
  });
  const queue = (operation: 'create' | 'delete', climbUuid: string, angle = 40) =>
    enqueue(
      db,
      'user_favorites',
      operation,
      { boardName: 'kilter', climbUuid, angle },
      `${operation}-${climbUuid}-${angle}`,
    );
  const withWrites = (...entries: ReturnType<typeof entry>[]) => withPhoneFavoriteWrites(db, 'viewer', entries);
  const uuids = async (...entries: ReturnType<typeof entry>[]) =>
    (await withWrites(...entries)).map(({ climbUuid }) => climbUuid);

  it('has a save for each row the server stored, so the row that was tapped reads as saved', async () => {
    expect(await withWrites(entry('one', ['one', 'one-old']))).toEqual([
      { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: false, savedAt: T1, isSent: false },
      {
        boardType: 'kilter',
        climbUuid: 'one-old',
        canonicalUuid: 'one',
        angle: 40,
        isMirror: false,
        savedAt: T1,
        isSent: false,
      },
    ]);
    // Saved under the duplicate alone.
    expect(await uuids(entry('one', ['one-old']))).toEqual(['one-old']);
  });

  it('counts taps still waiting, and those set aside, over the server’s rows', async () => {
    await insertSave('added', { savedAt: T2, angle: 25 });
    await queue('create', 'added', 25);
    await db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
    await queue('delete', 'taken-off');
    const saves = await withWrites(entry('taken-off'), entry('kept'));
    expect(saves.map(({ climbUuid, savedAt, angle }) => [climbUuid, savedAt, angle])).toEqual([
      ['kept', T1, 40],
      // Placed by its own row on this phone.
      ['added', T2, 25],
    ]);
  });

  it('changes nothing for a climb that is on the list already', async () => {
    await queue('create', 'one', 20);
    expect(await withWrites(entry('one'))).toMatchObject([{ climbUuid: 'one', angle: 40, savedAt: T1 }]);
  });

  it('leaves the taps of another account out, and works with no database', async () => {
    await queue('delete', 'one');
    expect(await uuids(entry('one'))).toEqual([]);
    await stampLocalUserId(db, 'someone-else');
    expect(await uuids(entry('one'))).toEqual(['one']);
    expect(await withPhoneFavoriteWrites(null, 'viewer', [entry('one')])).toHaveLength(1);
  });
});
