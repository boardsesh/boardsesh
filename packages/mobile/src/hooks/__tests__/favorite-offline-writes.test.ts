// The favourites writes as Climb later uses them. The keys and the queue of one
// climb at two angles: use-offline-mutations.test.ts.

import { describe, expect, it, vi } from 'vitest';
import {
  db,
  DISK_MESSAGE,
  LOCK_MESSAGE,
  notifyOutboxChangedMock,
  withFailingTransactions,
} from './offline-mutation-fixture';
import { enqueue, stampLocalUserId } from '@boardsesh/offline-sync';
import { addFavoriteLocal, dropFavoritesLocal, removeFavoriteLocal } from '../favorite-offline-writes';

vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';
const climb = (climbUuid: string, angle = 40) => ({ boardName: 'kilter', climbUuid, angle });
const userId = 'viewer';

const rows = () =>
  db.getAllAsync<{ climb_uuid: string; angle: number; created_at: string }>(
    'SELECT climb_uuid, angle, created_at FROM user_favorites ORDER BY climb_uuid, angle',
  );
const remains = async () => (await rows()).map(({ climb_uuid: climbUuid }) => climbUuid);
const queued = async () =>
  (
    await db.getAllAsync<{ operation: string; status: string; payload: string }>(
      'SELECT operation, status, payload FROM pending_mutations ORDER BY id',
    )
  ).map(({ operation, status, payload }) => ({ operation, status, ...(JSON.parse(payload) as object) }));
const operations = async () =>
  (await db.getAllAsync<{ operation: string; payload: string }>('SELECT * FROM pending_mutations ORDER BY id')).map(
    ({ operation, payload }) => [operation, (JSON.parse(payload) as { climbUuid: string }).climbUuid],
  );
/** A row the pull brought: the server's time, and the climb it shows for a duplicate. */
const pulled = (climbUuid: string, { angle = 40, canonical = climbUuid, at = T1 } = {}) =>
  db.runAsync(
    `INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at, canonical_climb_uuid)
     VALUES ('kilter', ?, ?, 'viewer', ?, ?, ?)`,
    [climbUuid, angle, at, at, canonical],
  );
/** What the drainer does with a write the server refuses for good. */
const setQueuedAside = () => db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
/** A save an earlier version queued, for the store before this one. */
const queueOldSave = (climbUuid: string) =>
  enqueue(
    db,
    'user_climb_later',
    'create',
    { boardType: 'kilter', climbUuid, angle: 40, isMirror: true, savedAt: T1 },
    `add:user_climb_later:kilter:${climbUuid}`,
  );

describe('saving a climb', () => {
  it('writes the row with the time of the tap, and queues it without: the server dates it', async () => {
    await stampLocalUserId(db, userId);
    await addFavoriteLocal(db, climb('one'), { userId, savedAt: T1 });
    expect(await db.getAllAsync('SELECT * FROM user_favorites')).toEqual([
      expect.objectContaining({ climb_uuid: 'one', angle: 40, user_id: 'viewer', created_at: T1, is_own_write: 1 }),
    ]);
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...climb('one') }]);
    expect(notifyOutboxChangedMock).toHaveBeenCalledOnce();
  });

  it('keeps the row and the place a climb has already, at another angle too', async () => {
    await pulled('one', { angle: 20 });
    await addFavoriteLocal(db, climb('one', 40), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 20, created_at: T1 }]);
  });

  it('cancels a removal still waiting, one from the store before this too', async () => {
    await pulled('one');
    await removeFavoriteLocal(db, climb('one'), { userId });
    await enqueue(
      db,
      'user_climb_later',
      'delete',
      { boardType: 'kilter', climbUuid: 'one' },
      'del:user_climb_later:kilter:one',
    );
    await addFavoriteLocal(db, climb('one'), { userId, savedAt: T1 });
    expect(await operations()).toEqual([['create', 'one']]);
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 40, created_at: T1 }]);
  });

  it('goes back to the angle and time the server still has, when its remove was never sent', async () => {
    await pulled('one', { angle: 20 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one', 45), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 20, created_at: T1 }]);
    // Off and on again: still the server's row, not the phone's idea of it.
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one', 50), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 20, created_at: T1 }]);
  });

  it('is a new save when the server never had the one that was taken off', async () => {
    await addFavoriteLocal(db, climb('one', 40), { userId, savedAt: T1 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one', 25), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 25, created_at: T2 }]);
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...climb('one', 25) }]);
  });

  it('forgets the row the server had, once it has the remove', async () => {
    await pulled('one', { angle: 20 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await db.runAsync('DELETE FROM pending_mutations');
    await addFavoriteLocal(db, climb('one', 45), { userId, savedAt: T1 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one', 25), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 25, created_at: T2 }]);
  });

  it('is a new save when the remove of its duplicate still goes to the server, whatever was off before', async () => {
    await pulled('one', { angle: 20 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one'), { userId });
    await pulled('one-old', { angle: 30, canonical: 'one' });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one', 45), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 45, created_at: T2 }]);
    expect(await operations()).toEqual([
      ['delete', 'one-old'],
      ['create', 'one'],
    ]);
  });

  it('is a new save, at the angle of the tap, once the server has the remove', async () => {
    await pulled('one', { angle: 20 });
    await removeFavoriteLocal(db, climb('one'), { userId });
    await db.runAsync('DELETE FROM pending_mutations');
    await addFavoriteLocal(db, climb('one', 45), { userId, savedAt: T2 });
    expect(await rows()).toEqual([{ climb_uuid: 'one', angle: 45, created_at: T2 }]);
  });

  it('leaves neither row nor queue entry when the phone cannot write', async () => {
    const failing = withFailingTransactions(db, 1, DISK_MESSAGE);
    await expect(addFavoriteLocal(failing, climb('one'), { userId })).rejects.toThrow(DISK_MESSAGE);
    expect([await rows(), await queued()]).toEqual([[], []]);
  });
});

describe('taking a climb off', () => {
  it('takes every angle of it, and saves that were waiting or set aside', async () => {
    await pulled('one', { angle: 20 });
    await pulled('one', { angle: 40 });
    await pulled('two');
    await queueOldSave('one');
    await setQueuedAside();
    await removeFavoriteLocal(db, climb('one', 55), { userId });
    expect(await remains()).toEqual(['two']);
    expect(await queued()).toEqual([{ operation: 'delete', status: 'pending', ...climb('one', 55) }]);
  });

  it.each(['one', 'one-old'])('finds the duplicate in SQLite when only %s is named', async (named) => {
    await pulled('one');
    await pulled('one-old', { canonical: 'one' });
    await pulled('two');
    await removeFavoriteLocal(db, climb(named), { userId });
    expect(await remains()).toEqual(['two']);
    expect((await operations()).sort()).toEqual([
      ['delete', 'one'],
      ['delete', 'one-old'],
    ]);
  });

  it('takes the ones the caller names, though the phone does not know they are one climb yet', async () => {
    await addFavoriteLocal(db, climb('one'), { userId });
    await addFavoriteLocal(db, climb('one-old'), { userId });
    await removeFavoriteLocal(db, climb('one'), { userId, duplicateUuids: ['one-old'] });
    expect(await remains()).toEqual([]);
    expect(await operations()).toEqual([
      ['delete', 'one'],
      ['delete', 'one-old'],
    ]);
  });
});

describe('quick taps on two rows of one climb, the first finding the database locked', () => {
  it.each([
    ['one', 'one-old'],
    ['one-old', 'one'],
  ])('keep a save of %s made after the remove', async (climbUuid, other) => {
    await pulled('one');
    await pulled('one-old', { canonical: 'one' });
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      removeFavoriteLocal(locked, climb(other), { userId }),
      addFavoriteLocal(locked, climb(climbUuid), { userId, savedAt: T2 }),
    ]);
    expect(await rows()).toEqual([{ climb_uuid: climbUuid, angle: 40, created_at: T2 }]);
    // The remove of the other row waits first, so the server ends with the save.
    expect(await operations()).toEqual([
      ['delete', other],
      ['create', climbUuid],
    ]);
  });

  it('leave nothing saved when the remove came last', async () => {
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      addFavoriteLocal(locked, climb('one'), { userId }),
      removeFavoriteLocal(locked, climb('one-old'), { userId, duplicateUuids: ['one'] }),
    ]);
    expect(await remains()).toEqual([]);
    expect(await operations()).toEqual([
      ['delete', 'one-old'],
      ['delete', 'one'],
    ]);
  });
});

describe('dropping what the server cleared', () => {
  it('drops every row of those climbs, sends nothing, and keeps a save that waits to be sent', async () => {
    await pulled('one', { angle: 20 });
    await pulled('one', { angle: 40 });
    await pulled('one-old', { canonical: 'one' });
    await pulled('kept');
    await pulled('again');
    await addFavoriteLocal(db, climb('again'), { userId });
    const before = await queued();
    await dropFavoritesLocal(
      db,
      userId,
      ['one', 'again'].map((climbUuid) => ({ boardType: 'kilter', climbUuid })),
    );
    // Another board's climb with that uuid is another climb.
    await dropFavoritesLocal(db, userId, [{ boardType: 'tension', climbUuid: 'kept' }]);
    expect(await remains()).toEqual(['again', 'kept']);
    expect(await queued()).toEqual(before);
  });

  it('drops a row by its own uuid when the link it was pulled with is out of date', async () => {
    await pulled('one-old', { canonical: 'moved-away' });
    await dropFavoritesLocal(
      db,
      userId,
      ['one', 'one-old'].map((climbUuid) => ({ boardType: 'kilter', climbUuid })),
    );
    expect(await remains()).toEqual([]);
  });

  it('waits its turn behind a tap that is being written', async () => {
    await pulled('one');
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      removeFavoriteLocal(locked, climb('one'), { userId }),
      dropFavoritesLocal(locked, userId, [{ boardType: 'kilter', climbUuid: 'one' }]),
      addFavoriteLocal(locked, climb('one'), { userId }),
    ]);
    expect(await remains()).toEqual(['one']);
    expect(await operations()).toEqual([['create', 'one']]);
  });
});

it('never writes to another account’s database', async () => {
  await stampLocalUserId(db, 'someone-else');
  await pulled('one');
  await expect(addFavoriteLocal(db, climb('two'), { userId })).rejects.toThrow('another account');
  await expect(removeFavoriteLocal(db, climb('one'), { userId })).rejects.toThrow('another account');
  await expect(dropFavoritesLocal(db, userId, [{ boardType: 'kilter', climbUuid: 'one' }])).rejects.toThrow(
    'another account',
  );
  expect(await remains()).toEqual(['one']);
  expect(await queued()).toEqual([]);
});
