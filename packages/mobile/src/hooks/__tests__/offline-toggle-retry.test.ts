import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  db,
  DISK_MESSAGE,
  LOCK_MESSAGE,
  parkedGraphqlFetch,
  reportEnqueueRevivedMock,
  reportEnqueueSuppressedMock,
  withFailingTransactions,
  type Row,
} from './offline-mutation-fixture';
import {
  addFavoriteLocal,
  removeFavoriteLocal,
  favoriteAddKey,
  favoriteRemoveKey,
  useOfflineFollowUser,
  useOfflineUnfollowUser,
  writeAuthorFollowLocal,
  writePlaylistSaveLocal,
} from '../use-offline-mutations';
import {
  beginGlobalPurge,
  getDeadLetterCount,
  OFFLINE_LOCAL_WRITE_BUDGET_MS,
  stampLocalUserId,
  WriteQueueTimeoutError,
} from '@boardsesh/offline-sync';
import { runPullWrite } from '@boardsesh/offline-sync/testing';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { setWriteFault } from '../../offline/dev/write-fault-injection';
import { runOrderedToggle } from '../../offline/interactive-write';
import { readAuthorSnapshot, saveAuthorSnapshot } from '../../db/queries/followed-authors-local';

describe('toggle order across retries', () => {
  const favorite = { boardName: 'kilter', climbUuid: 'target', angle: 40 };

  beforeEach(() => {
    vi.mocked(track).mockClear();
  });

  it.each([
    { waitMs: 5000, busyMs: 2500 },
    { waitMs: 8000, busyMs: 1000 },
  ])('keeps a favorite queued for $waitMs ms and caps SQLite at $busyMs ms', async ({ waitMs, busyMs }) => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const pull = runPullWrite(db, () => hold.promise, { site: 'page' });
    const add = addFavoriteLocal(db, favorite).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(waitMs);
    hold.resolve();
    await pull;
    expect(await add).toBeUndefined();
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: busyMs });
    expect(await db.getAllAsync<Row>('SELECT climb_uuid FROM user_favorites')).toEqual([{ climb_uuid: 'target' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: favoriteAddKey(favorite) },
    ]);
    expect(track).not.toHaveBeenCalled();
  });

  it('keeps a waiting favorite ahead of the next sync page during the old retry gap', async () => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const pull = runPullWrite(db, () => hold.promise, { site: 'page' });
    const next = runPullWrite(db, (txn) => txn.getAllAsync<Row>('SELECT climb_uuid FROM user_favorites'), {
      site: 'page',
    });
    const add = addFavoriteLocal(db, favorite);
    await vi.advanceTimersByTimeAsync(2550);
    hold.resolve();
    const [, seenByNextPull] = await Promise.all([pull, next]);
    await vi.advanceTimersByTimeAsync(100);
    await add;
    expect(seenByNextPull).toEqual([{ climb_uuid: 'target' }]);
  });

  it('rejects queued favorites before opening a transaction if the account changes during a slow pull', async () => {
    vi.useFakeTimers();
    const transactions = vi.spyOn(db, 'withExclusiveTransactionAsync');
    const hold = Promise.withResolvers<void>();
    const pull = runPullWrite(db, () => hold.promise, { site: 'page' });
    const add = expect(addFavoriteLocal(db, favorite)).rejects.toThrow('Account changed');
    const remove = expect(removeFavoriteLocal(db, favorite)).rejects.toThrow('Account changed');
    await vi.advanceTimersByTimeAsync(5000);
    beginGlobalPurge();
    hold.resolve();
    await Promise.all([pull, add, remove]);
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });

  it('expires only the old tap behind a pull and charges the next tap for its time in both queues', async () => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const pull = runPullWrite(db, () => hold.promise, { site: 'page' });
    const expired = expect(addFavoriteLocal(db, favorite)).rejects.toBeInstanceOf(WriteQueueTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    const remove = removeFavoriteLocal(db, favorite);
    await vi.advanceTimersByTimeAsync(OFFLINE_LOCAL_WRITE_BUDGET_MS - 500);
    await expired;
    hold.resolve();
    await Promise.all([pull, remove]);
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: 500 });
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: favoriteRemoveKey(favorite) },
    ]);
    expect(track).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.OfflineLocalWriteAttemptFailed,
      expect.objectContaining({ attempts: 1, elapsedMs: OFFLINE_LOCAL_WRITE_BUDGET_MS, lockSource: 'writer_timeout' }),
    );
  });

  it('keeps a later cross-angle removal last after the add loses its first writer turn', async () => {
    vi.useFakeTimers();
    setWriteFault('ios-lock', 1);
    const add = addFavoriteLocal(db, favorite);
    await vi.advanceTimersByTimeAsync(50);
    const remove = removeFavoriteLocal(db, { ...favorite, angle: 25 });
    // Behind the two: a duplicate of the climb has another uuid, so one line serves all climbs.
    const other = addFavoriteLocal(db, { ...favorite, climbUuid: 'other' });
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([add, remove, other]);
    expect(track).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.OfflineLocalWriteAttemptFailed,
      expect.objectContaining({ tableName: 'user_favorites', operation: 'create', attempts: 2, outcome: 'recovered' }),
    );
    expect(await db.getAllAsync<Row>('SELECT climb_uuid FROM user_favorites')).toEqual([{ climb_uuid: 'other' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations ORDER BY id')).toEqual([
      { idempotency_key: 'del:user_favorites:kilter:target:25' },
      { idempotency_key: 'add:user_favorites:kilter:other:40' },
    ]);
  });

  it.each(['playlist', 'setter', 'user'] as const)('keeps the latest %s intent after a retry', async (kind) => {
    vi.useFakeTimers();
    await stampLocalUserId(db, 'viewer');
    setWriteFault('ios-lock', 1);
    const add =
      kind === 'playlist'
        ? writePlaylistSaveLocal(db, 'viewer', 'target', true)
        : writeAuthorFollowLocal(db, 'viewer', kind, 'target', true);
    const startRemoval = () => {
      if (kind === 'playlist') {
        return writePlaylistSaveLocal(db, 'viewer', 'target', false);
      }
      if (kind === 'user') {
        return useOfflineUnfollowUser(db, parkedGraphqlFetch)('target');
      }
      return writeAuthorFollowLocal(db, 'viewer', kind, 'target', false);
    };
    const remove = startRemoval();
    await vi.advanceTimersByTimeAsync(150);
    await Promise.all([add, remove]);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'delete' }]);
  });

  it('keeps a user follow made while a linked setter unfollow retries', async () => {
    vi.useFakeTimers();
    await stampLocalUserId(db, 'viewer');
    await saveAuthorSnapshot(db, 'viewer', {
      authors: {
        setterUsernames: ['linked'],
        users: [{ userId: 'friend', boardAccounts: [{ boardType: 'kilter', username: 'linked' }] }],
      },
      incompleteUserIds: [],
    });
    setWriteFault('ios-lock', 1);
    const unfollow = writeAuthorFollowLocal(db, 'viewer', 'setter', 'linked', false);
    const follow = writeAuthorFollowLocal(db, 'viewer', 'user', 'friend', true);
    await vi.advanceTimersByTimeAsync(150);
    await Promise.all([unfollow, follow]);
    expect(await db.getAllAsync<Row>('SELECT following_id FROM user_follows')).toEqual([{ following_id: 'friend' }]);
    expect((await readAuthorSnapshot(db, 'viewer'))?.authors.users.map((user) => user.userId)).toEqual(['friend']);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations ORDER BY id')).toEqual([
      { idempotency_key: 'del:setter_follows:linked' },
      { idempotency_key: 'add:user_follows:friend' },
    ]);
  });

  it('checks the original account after a same-item wait, even if the previous write failed', async () => {
    vi.useFakeTimers();
    setWriteFault('ios-lock', 1);
    const add = expect(addFavoriteLocal(db, favorite)).rejects.toThrow('Account changed');
    const remove = expect(removeFavoriteLocal(db, favorite)).rejects.toThrow('Account changed');
    beginGlobalPurge();
    await vi.advanceTimersByTimeAsync(150);
    await Promise.all([add, remove]);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });

  it('expires a queued toggle on its original deadline without applying it later', async () => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const execute = db.execAsync.bind(db);
    // The first write must already hold the lock when its deadline passes.
    vi.spyOn(db, 'execAsync').mockImplementation(async (sql) => {
      await execute(sql);
      if (sql === 'BEGIN IMMEDIATE') {
        await hold.promise;
      }
    });
    const add = addFavoriteLocal(db, favorite);
    const expired = expect(removeFavoriteLocal(db, favorite)).rejects.toBeInstanceOf(WriteQueueTimeoutError);
    await vi.advanceTimersByTimeAsync(OFFLINE_LOCAL_WRITE_BUDGET_MS);
    await expired;
    hold.resolve();
    await add;
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'create' }]);
    await removeFavoriteLocal(db, favorite);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'delete' }]);
    expect(track).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.OfflineLocalWriteAttemptFailed,
      expect.objectContaining({
        tableName: 'user_favorites',
        operation: 'delete',
        attempts: 0,
        elapsedMs: OFFLINE_LOCAL_WRITE_BUDGET_MS,
        outcome: 'exhausted',
        isLockError: true,
      }),
    );
  });

  it('reports a follow expired behind another author when the app resumes before timers run', async () => {
    vi.useFakeTimers();
    await stampLocalUserId(db, 'viewer');
    const started = Promise.withResolvers<void>();
    const hold = Promise.withResolvers<void>();
    const setter = runOrderedToggle(db, 'setter_follows', 'setter', 'create', () => {
      started.resolve();
      return hold.promise;
    });
    await started.promise;
    const expired = expect(writeAuthorFollowLocal(db, 'viewer', 'user', 'friend', true)).rejects.toBeInstanceOf(
      WriteQueueTimeoutError,
    );
    const elapsedMs = OFFLINE_LOCAL_WRITE_BUDGET_MS + 500;
    vi.setSystemTime(Date.now() + elapsedMs);
    const next = writeAuthorFollowLocal(db, 'viewer', 'user', 'next', true);
    hold.resolve();
    await Promise.all([setter, expired, next]);
    expect(await db.getAllAsync<Row>('SELECT following_id FROM user_follows')).toEqual([{ following_id: 'next' }]);
    expect(track).toHaveBeenCalledExactlyOnceWith(
      SHARED_EVENTS.OfflineLocalWriteAttemptFailed,
      expect.objectContaining({
        tableName: 'user_follows',
        operation: 'create',
        attempts: 0,
        elapsedMs,
        outcome: 'exhausted',
        isLockError: true,
      }),
    );
  });
});

// The ladder is a class fix, not a tick fix: favorites and follows lost writes
// the same way and reported nothing at all. They keep today's reject-and-revert
// behaviour on a hard failure — only the retry (and the new event) are new.
describe('retry ladder across every local write', () => {
  const favorite = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };

  it('addFavoriteLocal recovers and lands the same state as an uncontended run', async () => {
    await addFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    const rows = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(rows).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe(favoriteAddKey(favorite));
  });

  it('removeFavoriteLocal recovers', async () => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at) VALUES ('kilter', 'climb-9', 40, 'now', 'now')",
    );

    await removeFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toHaveLength(0);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe(favoriteRemoveKey(favorite));
  });

  it('the follow hooks recover', async () => {
    const followUser = useOfflineFollowUser(withFailingTransactions(db, 1, LOCK_MESSAGE), parkedGraphqlFetch);

    await followUser('user-42');

    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_follows:user-42');
  });

  it('the unfollow hook recovers', async () => {
    await db.runAsync(
      "INSERT INTO user_follows (following_id, created_at, updated_at) VALUES ('user-42', 'now', 'now')",
    );
    const unfollowUser = useOfflineUnfollowUser(withFailingTransactions(db, 1, LOCK_MESSAGE), parkedGraphqlFetch);

    await unfollowUser('user-42');

    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toHaveLength(0);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_follows:user-42');
  });

  it('rethrows a non-lock favorite failure untouched (favorites are NOT degraded)', async () => {
    await expect(addFavoriteLocal(withFailingTransactions(db, 1, DISK_MESSAGE), favorite)).rejects.toThrow(
      DISK_MESSAGE,
    );
    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toHaveLength(0);
  });

  // A retried write re-runs `enqueue`, which can now see a row a previous attempt
  // committed. That is only safe because reportEnqueueSuppressed early-returns
  // unless the existing row is a dead letter — pinned here rather than left as an
  // accident of the reporter's filter.
  it('never reports a suppressed enqueue just because the write was retried', async () => {
    await addFavoriteLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), favorite);

    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });
});

// Issue #4331. `enqueue` is INSERT OR IGNORE against a UNIQUE idempotency key,
// so a dead-lettered favorite/follow used to own that key forever: every later
// tap wrote the local row, was dropped at enqueue time, and produced no queue
// row to drain — the heart stayed filled and the server never heard about it.
// These call sites now opt into `reviveDeadLetter`, and their cancel DELETEs
// clear a dead-lettered OPPOSITE key as well as a pending one.
describe('a dead-lettered key no longer swallows the next write', () => {
  const favorite = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };

  async function deadLetterExistingRow(idempotencyKey: string) {
    await db.runAsync(
      "UPDATE pending_mutations SET status = 'dead_letter', retry_count = 3, last_error = ? WHERE idempotency_key = ?",
      [LOCK_MESSAGE, idempotencyKey],
    );
  }

  function readRow(idempotencyKey: string) {
    return db.getFirstAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [idempotencyKey]);
  }

  it('a repeat favorite add revives the row instead of vanishing', async () => {
    await addFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteAddKey(favorite));
    reportEnqueueSuppressedMock.mockClear();

    await addFavoriteLocal(db, favorite);

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_favorites', 'create');
    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(await readRow(favoriteAddKey(favorite))).toMatchObject({
      status: 'pending',
      retry_count: 0,
      last_error: null,
    });
    const rows = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(rows).toHaveLength(1);
  });

  it('a repeat favorite remove revives its own key', async () => {
    await removeFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteRemoveKey(favorite));
    reportEnqueueSuppressedMock.mockClear();

    await removeFavoriteLocal(db, favorite);

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_favorites', 'delete');
    expect(await readRow(favoriteRemoveKey(favorite))).toMatchObject({ status: 'pending' });
  });

  it('a repeat follow revives its own key', async () => {
    const followUser = useOfflineFollowUser(db, parkedGraphqlFetch);
    await followUser('user-42');
    await deadLetterExistingRow('add:user_follows:user-42');
    reportEnqueueSuppressedMock.mockClear();

    await followUser('user-42');

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_follows', 'create');
    expect(await readRow('add:user_follows:user-42')).toMatchObject({ status: 'pending' });
  });

  it('a repeat unfollow revives its own key', async () => {
    const unfollowUser = useOfflineUnfollowUser(db, parkedGraphqlFetch);
    await unfollowUser('user-42');
    await deadLetterExistingRow('del:user_follows:user-42');
    reportEnqueueSuppressedMock.mockClear();

    await unfollowUser('user-42');

    expect(reportEnqueueRevivedMock).toHaveBeenCalledWith('user_follows', 'delete');
    expect(await readRow('del:user_follows:user-42')).toMatchObject({ status: 'pending' });
  });

  // A dead letter is not in flight, so the cancel DELETE may clear it. Leaving
  // it behind would keep the "Sync issues" badge lit for an action the user has
  // since reversed — and poison the key on the next toggle back.
  it('removing a favorite clears a dead-lettered add, and adding clears a dead-lettered remove', async () => {
    await addFavoriteLocal(db, favorite);
    await deadLetterExistingRow(favoriteAddKey(favorite));

    await removeFavoriteLocal(db, favorite);

    expect(await readRow(favoriteAddKey(favorite))).toBeNull();
    expect(await getDeadLetterCount(db)).toBe(0);

    await deadLetterExistingRow(favoriteRemoveKey(favorite));
    await addFavoriteLocal(db, favorite);

    expect(await readRow(favoriteRemoveKey(favorite))).toBeNull();
    expect(await getDeadLetterCount(db)).toBe(0);
  });

  it('reports a live pending duplicate as pending, not as a loss', async () => {
    await addFavoriteLocal(db, favorite);
    reportEnqueueSuppressedMock.mockClear();

    await addFavoriteLocal(db, favorite);

    expect(reportEnqueueSuppressedMock).toHaveBeenCalledWith('user_favorites', 'create', 'pending');
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });

  it('never fires on a fresh insert', async () => {
    await addFavoriteLocal(db, favorite);
    expect(reportEnqueueSuppressedMock).not.toHaveBeenCalled();
    expect(reportEnqueueRevivedMock).not.toHaveBeenCalled();
  });
});
