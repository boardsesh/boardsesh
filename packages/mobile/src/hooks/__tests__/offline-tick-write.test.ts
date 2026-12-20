import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  db,
  DISK_MESSAGE,
  LOCK_MESSAGE,
  notifyOutboxChangedMock,
  withFailingTransactions,
  type Row,
} from './offline-mutation-fixture';
import { enqueueTickOutboxOnly, writeTickLocal, type SaveTickInput } from '../use-offline-mutations';
import { beginGlobalPurge, runMigrations, stampLocalUserId, WriteQueueTimeoutError } from '@boardsesh/offline-sync';
import { createTestDatabase, runPullWrite } from '@boardsesh/offline-sync/testing';
import { captureLocalWriteWindow } from '../../offline/local-write-window';
import { getWriteFault, setWriteFault } from '../../offline/dev/write-fault-injection';
import { searchClimbsLocal } from '../../db/queries/search-climbs-local';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';

// A full SaveTickInput as the UI builds it (carries climbedAt + sessionId).
function makeTickInput(overrides: Partial<SaveTickInput> = {}): SaveTickInput {
  return {
    boardType: 'kilter',
    climbUuid: 'climb-1',
    angle: 40,
    isMirror: true,
    status: 'send',
    attemptCount: 2,
    quality: 3,
    difficulty: 20,
    isBenchmark: false,
    comment: 'nice',
    climbedAt: '2024-05-30T10:00:00.000Z',
    ...overrides,
  };
}

describe('writeTickLocal', () => {
  it('keeps a tick queued behind a seven-second pull and commits both rows once', async () => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const first = runPullWrite(db, () => hold.promise, { site: 'page' });
    const tick = writeTickLocal(db, makeTickInput({ uuid: 'waiting' }), 'waiting').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(7000);
    hold.resolve();
    await first;
    expect(await tick).toBeUndefined();
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: 2000 });
    expect(await db.getAllAsync<Row>('SELECT uuid FROM boardsesh_ticks')).toEqual([{ uuid: 'waiting' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: 'waiting' },
    ]);
    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  it('retains priority when a pull releases during the old retry gap', async () => {
    vi.useFakeTimers();
    const hold = Promise.withResolvers<void>();
    const first = runPullWrite(db, () => hold.promise, { site: 'page' });
    const next = runPullWrite(db, (txn) => txn.getAllAsync<Row>('SELECT uuid FROM boardsesh_ticks'), { site: 'page' });
    const tick = writeTickLocal(db, makeTickInput(), 'first');
    await vi.advanceTimersByTimeAsync(2550);
    hold.resolve();
    const [, seenByNextPull] = await Promise.all([first, next, tick]);
    expect(seenByNextPull).toEqual([{ uuid: 'first' }]);
  });

  it('deducts time spent in transaction setup just before taking the SQLite lock', async () => {
    vi.useFakeTimers();
    const writeWindow = captureLocalWriteWindow();
    const exec = db.execAsync.bind(db);
    vi.spyOn(db, 'execAsync').mockImplementation(async (sql) => {
      await exec(sql);
      if (sql === 'COMMIT') {
        vi.setSystemTime(writeWindow.deadlineMs - 25);
      }
    });
    await writeTickLocal(db, makeTickInput(), 'short', writeWindow);
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: 25 });
    expect(await db.getAllAsync<Row>('SELECT uuid FROM boardsesh_ticks')).toEqual([{ uuid: 'short' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: 'short' },
    ]);
  });

  it('restores the transaction on expiry during setup and lets the next tick save', async () => {
    vi.useFakeTimers();
    const writeWindow = captureLocalWriteWindow();
    const exec = db.execAsync.bind(db);
    const execute = vi.spyOn(db, 'execAsync').mockImplementation(async (sql) => {
      await exec(sql);
      if (sql === 'COMMIT') {
        vi.setSystemTime(writeWindow.deadlineMs);
      }
    });
    await expect(writeTickLocal(db, makeTickInput(), 'late', writeWindow)).rejects.toBeInstanceOf(
      WriteQueueTimeoutError,
    );
    expect(execute).not.toHaveBeenCalledWith(expect.stringContaining('BEGIN IMMEDIATE'));
    expect(notifyOutboxChangedMock).not.toHaveBeenCalled();
    execute.mockRestore();
    await writeTickLocal(db, makeTickInput(), 'next');
    expect(await db.getAllAsync<Row>('SELECT uuid FROM boardsesh_ticks')).toEqual([{ uuid: 'next' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: 'next' },
    ]);
  });

  it('writes a waiting tick before a second pull opens its own connection', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'tick-pull-'));
    const fileDb = createTestDatabase(join(directory, 'boardsesh.db'));
    try {
      await runMigrations(fileDb);
      await stampLocalUserId(fileDb, 'viewer');
      const transactions = vi.spyOn(fileDb, 'withExclusiveTransactionAsync');
      const entered = Promise.withResolvers<void>();
      const hold = Promise.withResolvers<void>();
      const first = runPullWrite(
        fileDb,
        async () => {
          entered.resolve();
          await hold.promise;
        },
        { site: 'page' },
      );
      await entered.promise;
      const second = runPullWrite(fileDb, (txn) => txn.getAllAsync<Row>('SELECT uuid, user_id FROM boardsesh_ticks'), {
        site: 'page',
      });
      const tick = writeTickLocal(fileDb, makeTickInput({ uuid: 'waiting' }), 'waiting');
      hold.resolve();
      const [, seenBySecondPull] = await Promise.all([first, second, tick]);
      expect(transactions).toHaveBeenCalledTimes(3);
      expect(seenBySecondPull).toEqual([{ uuid: 'waiting', user_id: 'viewer' }]);
      expect(await fileDb.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
        { idempotency_key: 'waiting' },
      ]);
    } finally {
      fileDb.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('does not let a queued tick or its fallback survive a global wipe', async () => {
    const writeWindow = captureLocalWriteWindow();
    const input = makeTickInput({ uuid: 'stale' });
    const first = runPullWrite(db, async () => beginGlobalPurge(), { site: 'page' });
    const tick = writeTickLocal(db, input, 'stale', writeWindow);
    await expect(tick).rejects.toThrow('Account changed');
    await first;
    await expect(enqueueTickOutboxOnly(db, input, 'stale', writeWindow)).rejects.toThrow('Account changed');
    expect(await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
    expect(notifyOutboxChangedMock).not.toHaveBeenCalled();
  });

  it('leaves one queued payload after ambiguous commits and an outbox-only retry', async () => {
    const input = makeTickInput({ uuid: 'ambiguous' });
    const writeWindow = captureLocalWriteWindow();
    setWriteFault('commit-then-throw', 2);
    await expect(writeTickLocal(db, input, 'ambiguous', writeWindow)).rejects.toThrow(LOCK_MESSAGE);
    expect(getWriteFault().remaining).toBe(0);
    await enqueueTickOutboxOnly(db, input, 'ambiguous', writeWindow);
    expect(await db.getAllAsync<Row>('SELECT uuid FROM boardsesh_ticks')).toEqual([{ uuid: 'ambiguous' }]);
    expect(await db.getAllAsync<Row>('SELECT idempotency_key, payload FROM pending_mutations')).toEqual([
      { idempotency_key: 'ambiguous', payload: JSON.stringify(input) },
    ]);
    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  it('inserts a tick row matching the DDL columns and enqueues the FULL input', async () => {
    const input = makeTickInput({ sessionId: 'session-7' });

    await writeTickLocal(db, input, 'tick-uuid-1');

    const tick = await db.getFirstAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-uuid-1']);
    expect(tick).not.toBeNull();
    expect(tick?.board_type).toBe('kilter');
    expect(tick?.is_mirror).toBe(1);
    expect(tick?.is_benchmark).toBe(0);
    // climbedAt + sessionId now persist locally (the gap that dead-lettered before).
    expect(tick?.climbed_at).toBe('2024-05-30T10:00:00.000Z');
    expect(tick?.session_id).toBe('session-7');

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-uuid-1',
    ]);
    expect(queued).toHaveLength(1);
    expect(queued[0].table_name).toBe('boardsesh_ticks');
    expect(queued[0].operation).toBe('create');

    // The enqueued payload carries climbedAt (verbatim full input) — the backend
    // SaveTickInput contract is now satisfied.
    const payload = JSON.parse(queued[0].payload as string) as Record<string, unknown>;
    expect(payload.climbedAt).toBe('2024-05-30T10:00:00.000Z');
    expect(payload.sessionId).toBe('session-7');

    // Exactly once per committed write — the connectivity banner's "N changes
    // waiting" count is driven off this, and a write that queues silently would
    // leave the climber's send uncounted until the next drain tick.
    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  // The local row is stamped with the phone's copy of the climb's version, so
  // the local sent marks (which compare it with the climb's holds version)
  // count the send before the pull. The queued payload never carries a version:
  // the server picks it.
  it("stamps the local row with the phone's climb version and queues no version", async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 0, 3, 2)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-1');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-1',
    ]);
    expect(tick?.climb_revision).toBe(3);

    const queued = await db.getFirstAsync<Row>('SELECT payload FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-rev-1',
    ]);
    expect('climbRevision' in (JSON.parse(queued?.payload as string) as Record<string, unknown>)).toBe(false);
  });

  it("does not take another board's climb version", async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'tension', 1, 'Other board', 'p1r12', 1, 0, 5, 5)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-other');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-other',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  // Why the stamp exists: local search counts a send only when its version is
  // at or past the climb's holds version, and a NULL reads as 1.
  it('a tick written on a climb whose holds moved reads back as sent in local search', async () => {
    await stampLocalUserId(db, 'viewer');
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_listed, is_draft,
         compatible_size_ids, revision_number, holds_revision_number, created_at, updated_at)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 1, 0, '[5]', 3, 3,
         '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
    );
    await writeTickLocal(db, makeTickInput({ isMirror: false }), 'tick-sent');

    const { climbs } = await searchClimbsLocal(db, {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 40,
      page: 0,
      pageSize: 20,
      sortBy: 'ascents',
      sortOrder: 'desc',
    } as ClimbSearchInput);
    expect(climbs.find((climb) => climb.uuid === 'climb-1')?.userAscents).toBe(1);
  });

  it('leaves the local version NULL when the phone row has no version yet', async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Pre-v11 row', 'p1r12', 1, 0, NULL, NULL)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-rev-null');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-null',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  it('does not re-stamp a tick on a retried write', async () => {
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, is_draft, revision_number, holds_revision_number)
       VALUES ('climb-1', 'kilter', 1, 'Edited', 'p1r12', 1, 0, 3, 3)`,
    );
    await writeTickLocal(db, makeTickInput(), 'tick-retried');
    await db.runAsync("UPDATE board_climbs SET revision_number = 5, holds_revision_number = 5 WHERE uuid = 'climb-1'");
    await writeTickLocal(db, makeTickInput(), 'tick-retried');

    const ticks = await db.getAllAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-retried',
    ]);
    expect(ticks).toEqual([{ climb_revision: 3 }]);
  });

  it('leaves the local version NULL when the phone holds no copy of the climb', async () => {
    await writeTickLocal(db, makeTickInput(), 'tick-rev-2');

    const tick = await db.getFirstAsync<Row>('SELECT climb_revision FROM boardsesh_ticks WHERE uuid = ?', [
      'tick-rev-2',
    ]);
    expect(tick?.climb_revision).toBeNull();
  });

  it('persists a null session_id when the input omits sessionId', async () => {
    await writeTickLocal(db, makeTickInput(), 'tick-uuid-2');

    const tick = await db.getFirstAsync<Row>('SELECT session_id FROM boardsesh_ticks WHERE uuid = ?', ['tick-uuid-2']);
    expect(tick?.session_id).toBeNull();
  });

  // Issue #4315. The transaction is atomic, so losing the lock used to roll back
  // the tick row AND the outbox row — the send vanished. One retry is what makes
  // an ordinary contended save land.
  it('recovers a lock-contended write on the retry and lands exactly one tick and one queue row', async () => {
    await writeTickLocal(withFailingTransactions(db, 1, LOCK_MESSAGE), makeTickInput(), 'tick-retry-1');

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-retry-1']);
    expect(ticks).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-retry-1',
    ]);
    expect(queued).toHaveLength(1);
  });

  // A SQLITE_BUSY can surface at COMMIT, so a retry can follow an attempt that
  // actually landed. The tick INSERT is OR IGNORE precisely so that re-run is a
  // no-op rather than a UNIQUE violation.
  it('is idempotent when the same uuid is written twice (commit-then-throw safety)', async () => {
    const input = makeTickInput();
    await writeTickLocal(db, input, 'tick-twice');
    await writeTickLocal(db, input, 'tick-twice');

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks WHERE uuid = ?', ['tick-twice']);
    expect(ticks).toHaveLength(1);
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-twice',
    ]);
    expect(queued).toHaveLength(1);
  });

  it('rethrows a non-lock error without a second attempt', async () => {
    const flaky = withFailingTransactions(db, 1, DISK_MESSAGE);

    await expect(writeTickLocal(flaky, makeTickInput(), 'tick-disk')).rejects.toThrow(DISK_MESSAGE);

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks');
    expect(ticks).toHaveLength(0);
    // Nothing was queued, so nothing may claim it was: the connectivity banner
    // would show "1 change waiting" over an outbox that never got the row.
    expect(notifyOutboxChangedMock).not.toHaveBeenCalled();
  });

  // The adapter stamps input.uuid before the first write so the queued replay and
  // any network fall-through name the same server row. If the payload ever lost
  // it, the fall-through would log a second send.
  it('carries a caller-stamped input.uuid into the enqueued payload, matching the key', async () => {
    const input = makeTickInput({ uuid: 'tick-stamped' });

    await writeTickLocal(db, input, 'tick-stamped');

    const queued = await db.getFirstAsync<Row>('SELECT * FROM pending_mutations WHERE idempotency_key = ?', [
      'tick-stamped',
    ]);
    const payload = JSON.parse(queued?.payload as string) as Record<string, unknown>;
    expect(payload.uuid).toBe('tick-stamped');
    expect(payload.uuid).toBe(queued?.idempotency_key);
  });
});

// Issue #4315. The tick can survive on its outbox row alone: the drainer replays
// a queued mutation from its payload, so the local boardsesh_ticks row only ever
// served LOCAL reads (the "waiting to sync" badge, the offline logbook).
describe('enqueueTickOutboxOnly', () => {
  it('waits for the writer without extending the fallback SQLite busy timeout', async () => {
    vi.useFakeTimers();
    const writeWindow = captureLocalWriteWindow();
    vi.setSystemTime(writeWindow.deadlineMs - 4500);
    const hold = Promise.withResolvers<void>();
    const first = runPullWrite(db, () => hold.promise, { site: 'page' });
    const fallback = enqueueTickOutboxOnly(db, makeTickInput(), 'waiting', writeWindow);
    await vi.advanceTimersByTimeAsync(3000);
    hold.resolve();
    await Promise.all([first, fallback]);
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: 1000 });
    expect(await db.getAllAsync<Row>('SELECT idempotency_key FROM pending_mutations')).toEqual([
      { idempotency_key: 'waiting' },
    ]);
  });

  it('deducts the queue wait from the time SQLite can spend waiting on an external writer', async () => {
    vi.useFakeTimers();
    const writeWindow = captureLocalWriteWindow();
    vi.setSystemTime(writeWindow.deadlineMs - 75);
    const hold = Promise.withResolvers<void>();
    const first = runPullWrite(db, () => hold.promise, { site: 'page' });
    const fallback = enqueueTickOutboxOnly(db, makeTickInput(), 'waiting', writeWindow);
    await vi.advanceTimersByTimeAsync(50);
    hold.resolve();
    await Promise.all([first, fallback]);
    // The in-memory adapter keeps its transaction connection available to inspect.
    expect(await db.getFirstAsync<Row>('PRAGMA busy_timeout')).toEqual({ timeout: 25 });
  });

  it('expires a queued fallback without starting a late transaction after the holder releases', async () => {
    vi.useFakeTimers();
    const writeWindow = captureLocalWriteWindow();
    vi.setSystemTime(writeWindow.deadlineMs - 50);
    const transactions = vi.spyOn(db, 'withExclusiveTransactionAsync');
    const hold = Promise.withResolvers<void>();
    const first = runPullWrite(db, () => hold.promise, { site: 'page' });
    const fallback = enqueueTickOutboxOnly(db, makeTickInput(), 'expired', writeWindow);
    const expired = expect(fallback).rejects.toBeInstanceOf(WriteQueueTimeoutError);
    await vi.advanceTimersByTimeAsync(50);
    hold.resolve();
    await Promise.all([first, expired]);
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
    expect(notifyOutboxChangedMock).not.toHaveBeenCalled();
  });

  it('writes the queue row and NO tick row, with the payload the full write would have queued', async () => {
    const input = makeTickInput({ uuid: 'degraded-1', sessionId: 'session-7' });

    await enqueueTickOutboxOnly(db, input, 'degraded-1', captureLocalWriteWindow());

    const ticks = await db.getAllAsync<Row>('SELECT * FROM boardsesh_ticks');
    expect(ticks).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].table_name).toBe('boardsesh_ticks');
    expect(queued[0].operation).toBe('create');
    expect(queued[0].idempotency_key).toBe('degraded-1');
    expect(JSON.parse(queued[0].payload as string)).toEqual(input);
  });

  it('is a no-throw no-op when the key is already queued', async () => {
    const input = makeTickInput({ uuid: 'degraded-2' });
    await enqueueTickOutboxOnly(db, input, 'degraded-2', captureLocalWriteWindow());

    await expect(enqueueTickOutboxOnly(db, input, 'degraded-2', captureLocalWriteWindow())).resolves.toBeUndefined();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
  });

  it('retries once on a lock error', async () => {
    const flaky = withFailingTransactions(db, 1, LOCK_MESSAGE);

    await enqueueTickOutboxOnly(flaky, makeTickInput({ uuid: 'degraded-3' }), 'degraded-3', captureLocalWriteWindow());

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
  });
});
