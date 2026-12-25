import { describe, expect, it, vi } from 'vitest';
import {
  db,
  DISK_MESSAGE,
  LOCK_MESSAGE,
  notifyOutboxChangedMock,
  withFailingTransactions,
} from './offline-mutation-fixture';
import { enqueue, stampLocalUserId } from '@boardsesh/offline-sync';
import type { ClimbLaterSave } from '@boardsesh/climb-actions';
import {
  addClimbLaterLocal,
  clearClimbLaterLocal,
  climbLaterAddKey,
  climbLaterRemoveKey,
  removeClimbLaterLocal,
} from '../climb-later-offline-writes';

vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn(), addErrorBreadcrumb: vi.fn() }));

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';
const T3 = '2026-12-01T12:00:00.000Z';
const save = (climbUuid: string, savedAt = T1, angle: number | null = 40): ClimbLaterSave => ({
  boardType: 'kilter',
  climbUuid,
  angle,
  isMirror: true,
  savedAt,
});

const saved = () => db.getAllAsync('SELECT climb_uuid, angle, saved_at FROM user_climb_later ORDER BY climb_uuid');
const queued = async () =>
  (
    await db.getAllAsync<{ operation: string; status: string; payload: string }>(
      'SELECT operation, status, payload FROM pending_mutations ORDER BY id',
    )
  ).map(({ operation, status, payload }) => ({ operation, status, ...(JSON.parse(payload) as object) }));
/** What the drainer does with a write the server refuses for good. */
const setQueuedAside = () => db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");

describe('saving a climb', () => {
  it('writes the row and queues the same save', async () => {
    await stampLocalUserId(db, 'viewer');
    await addClimbLaterLocal(db, 'viewer', save('one'));

    expect(await db.getAllAsync('SELECT * FROM user_climb_later')).toEqual([
      {
        board_type: 'kilter',
        climb_uuid: 'one',
        angle: 40,
        is_mirror: 1,
        saved_at: T1,
        user_id: 'viewer',
        created_at: T1,
        updated_at: T1,
        canonical_climb_uuid: null,
      },
    ]);
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...save('one') }]);
    expect(notifyOutboxChangedMock).toHaveBeenCalledOnce();
  });

  it('again sends the new time and angle, not those of the save still waiting', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one', T1, 40));
    await addClimbLaterLocal(db, 'viewer', save('one', T2, 25));
    expect(await saved()).toEqual([{ climb_uuid: 'one', angle: 25, saved_at: T2 }]);
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...save('one', T2, 25) }]);
  });

  it('leaves neither row nor queue entry when the phone cannot write', async () => {
    const failing = withFailingTransactions(db, 1, DISK_MESSAGE);
    await expect(addClimbLaterLocal(failing, 'viewer', save('one'))).rejects.toThrow(DISK_MESSAGE);
    expect(await saved()).toEqual([]);
    expect(await queued()).toEqual([]);
  });
});

describe('taking a climb off', () => {
  it('cancels the save still waiting and sends the time of the save it takes off', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one'));
    await removeClimbLaterLocal(db, 'viewer', [save('one')]);
    expect(await saved()).toEqual([]);
    expect(await queued()).toEqual([
      { operation: 'delete', status: 'pending', boardType: 'kilter', climbUuid: 'one', savedAt: T1 },
    ]);
  });

  it('keeps a newer save this phone has pulled since', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one', T2));
    await removeClimbLaterLocal(db, 'viewer', [save('one', T1)]);
    expect(await saved()).toEqual([{ climb_uuid: 'one', angle: 40, saved_at: T2 }]);
  });

  it('replaces a write that was set aside after failing', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one'));
    await setQueuedAside();
    await removeClimbLaterLocal(db, 'viewer', [save('one')]);
    expect((await queued()).map(({ operation, status }) => [operation, status])).toEqual([['delete', 'pending']]);
  });
});

describe('taking off a climb whose duplicate was saved too', () => {
  const remains = async () => (await saved()).map((row) => (row as { climb_uuid: string }).climb_uuid);

  it.each([
    ['the climb first', T1, T2],
    ['the duplicate first', T2, T1],
  ])('takes both, saved %s, with the time of the newest', async (_order, climbSavedAt, duplicateSavedAt) => {
    const climb = save('one', climbSavedAt);
    const duplicate = save('one-old', duplicateSavedAt);
    await addClimbLaterLocal(db, 'viewer', climb);
    await addClimbLaterLocal(db, 'viewer', duplicate);
    await addClimbLaterLocal(db, 'viewer', save('two'));
    await db.runAsync("UPDATE user_climb_later SET canonical_climb_uuid = 'one' WHERE climb_uuid = 'one-old'");

    await removeClimbLaterLocal(db, 'viewer', [climb, duplicate]);

    expect(await remains()).toEqual(['two']);
    expect((await queued()).slice(1)).toEqual(
      ['one', 'one-old'].map((climbUuid) => ({
        operation: 'delete',
        status: 'pending',
        boardType: 'kilter',
        climbUuid,
        savedAt: T2,
      })),
    );
  });

  it.each(['one', 'one-old'])('finds the other in SQLite when only %s is named', async (named) => {
    await addClimbLaterLocal(db, 'viewer', save('one'));
    await addClimbLaterLocal(db, 'viewer', save('one-old'));
    await db.runAsync("UPDATE user_climb_later SET canonical_climb_uuid = 'one' WHERE climb_uuid = 'one-old'");
    await removeClimbLaterLocal(db, 'viewer', [save(named)]);
    expect(await remains()).toEqual([]);
    expect((await queued()).map(({ operation }) => operation)).toEqual(['delete', 'delete']);
  });

  it('leaves the other when it was saved since, on another phone', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one'));
    await db.runAsync(
      `INSERT INTO user_climb_later (board_type, climb_uuid, saved_at, canonical_climb_uuid)
       VALUES ('kilter', 'one-old', ?, 'one')`,
      [T3],
    );
    await removeClimbLaterLocal(db, 'viewer', [save('one')]);
    expect(await remains()).toEqual(['one-old']);
    expect(await queued()).toHaveLength(1);
  });
});

describe('quick taps on two rows of one climb, the first finding the database locked', () => {
  const climb = save('one', T1);
  const duplicate = save('one-old', T2);
  const operations = async () =>
    (await queued()).map((write) => [write.operation, (write as unknown as ClimbLaterSave).climbUuid]);

  it.each([
    ['one', [duplicate, climb]],
    ['one-old', [climb, duplicate]],
  ] as const)('keeps a save of %s made after the remove', async (climbUuid, removed) => {
    await addClimbLaterLocal(db, 'viewer', climb);
    await addClimbLaterLocal(db, 'viewer', duplicate);
    await db.runAsync("UPDATE user_climb_later SET canonical_climb_uuid = 'one' WHERE climb_uuid = 'one-old'");
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      removeClimbLaterLocal(locked, 'viewer', [...removed]),
      addClimbLaterLocal(locked, 'viewer', save(climbUuid, T3)),
    ]);
    expect(await saved()).toEqual([{ climb_uuid: climbUuid, angle: 40, saved_at: T3 }]);
    // The remove of the other row waits first, so the server ends with the save.
    const other = climbUuid === 'one' ? 'one-old' : 'one';
    expect(await operations()).toEqual([
      ['delete', other],
      ['create', climbUuid],
    ]);
  });

  it('leaves nothing saved when the remove came last', async () => {
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      addClimbLaterLocal(locked, 'viewer', climb),
      removeClimbLaterLocal(locked, 'viewer', [duplicate, climb]),
    ]);
    expect(await saved()).toEqual([]);
    expect(await operations()).toEqual([
      ['delete', 'one-old'],
      ['delete', 'one'],
    ]);
  });
});

describe('another account’s database', () => {
  it('is never written to', async () => {
    await stampLocalUserId(db, 'someone-else');
    await expect(addClimbLaterLocal(db, 'viewer', save('one'))).rejects.toThrow('another account');
    await expect(removeClimbLaterLocal(db, 'viewer', [save('one')])).rejects.toThrow('another account');
    await expect(clearClimbLaterLocal(db, 'viewer', T3)).rejects.toThrow('another account');
    expect(await saved()).toEqual([]);
    expect(await queued()).toEqual([]);
  });
});

describe('clearing the list', () => {
  it('drops every save up to that time, waiting and set aside alike, and nothing else', async () => {
    await addClimbLaterLocal(db, 'viewer', save('refused'));
    await setQueuedAside();
    await addClimbLaterLocal(db, 'viewer', save('waiting', T2));
    await addClimbLaterLocal(db, 'viewer', save('since', T3));
    await removeClimbLaterLocal(db, 'viewer', [save('taken-off')]);
    await enqueue(db, 'user_favorites', 'create', { climbUuid: 'one', boardName: 'kilter', savedAt: T1 }, 'heart');

    await expect(clearClimbLaterLocal(db, 'viewer', T2)).resolves.toBe(true);

    expect(await saved()).toEqual([{ climb_uuid: 'since', angle: 40, saved_at: T3 }]);
    expect((await queued()).map((write) => [write.operation, (write as unknown as ClimbLaterSave).climbUuid])).toEqual([
      ['create', 'since'],
      ['delete', 'taken-off'],
      ['create', 'one'],
    ]);
    // Only the newer save is left waiting, and it is not part of the clear.
    await expect(clearClimbLaterLocal(db, 'viewer', T2)).resolves.toBe(false);
  });

  it('waits for the saves tapped before it while the database is locked, and spares one tapped after', async () => {
    const locked = withFailingTransactions(db, 1, LOCK_MESSAGE);
    await Promise.all([
      ...['one', 'two', 'three'].map((climbUuid) => addClimbLaterLocal(locked, 'viewer', save(climbUuid))),
      clearClimbLaterLocal(locked, 'viewer', T2),
      addClimbLaterLocal(locked, 'viewer', save('since', T3)),
    ]);
    expect(await saved()).toEqual([{ climb_uuid: 'since', angle: 40, saved_at: T3 }]);
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...save('since', T3) }]);
  });
});

describe('a phone whose clock is years behind', () => {
  const wrongTime = '1970-01-02T00:00:00.000Z';

  it('sends no time, which the server would refuse, and loses neither the save nor the remove', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one', wrongTime));
    expect(await saved()).toEqual([{ climb_uuid: 'one', angle: 40, saved_at: wrongTime }]);
    const { savedAt: _omitted, ...withoutTime } = save('one');
    expect(await queued()).toEqual([{ operation: 'create', status: 'pending', ...withoutTime }]);

    // The pull has put the server's time on the row; the button may still hold the old one.
    await db.runAsync('UPDATE user_climb_later SET saved_at = ?', [T1]);
    await removeClimbLaterLocal(db, 'viewer', [save('one', wrongTime)]);
    expect(await saved()).toEqual([]);
    expect(await queued()).toEqual([{ operation: 'delete', status: 'pending', boardType: 'kilter', climbUuid: 'one' }]);
  });

  it('has its waiting saves cancelled by a clear like any other', async () => {
    await addClimbLaterLocal(db, 'viewer', save('one', wrongTime));
    await clearClimbLaterLocal(db, 'viewer', T1);
    expect(await saved()).toEqual([]);
    expect(await queued()).toEqual([]);
  });
});

it('keys a climb by board and uuid, whatever the angle', () => {
  expect(climbLaterAddKey(save('one', T1, 40))).toBe('add:user_climb_later:kilter:one');
  expect(climbLaterAddKey(save('one', T2, 25))).toBe(climbLaterAddKey(save('one')));
  expect(climbLaterRemoveKey(save('one'))).toBe('del:user_climb_later:kilter:one');
});
