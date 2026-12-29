// runPullWrite's ladder sizing, guard placement and telemetry (issue #5851).
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { OfflineDatabase, SqlExecutor } from '../../database';
import { WriteQueueTimeoutError } from '../../db/lock-errors';
import { runCoordinatedWrite } from '../../db/write-coordinator';
import { getSqliteWriteSite, runGuardedPullWrite, runPullWrite, setPullWriteSettledReporter } from '../pull-write';

function lockError(): Error {
  return new Error(
    "Call to function 'NativeDatabase.execAsync' has been rejected.\n→ Caused by: Error code 5: database is locked",
  );
}

// Connection setup can set other PRAGMAs in the same native call.
function busyTimeout(ms: number) {
  return expect.stringMatching(new RegExp(`^PRAGMA busy_timeout = ${ms}(?:;|$)`));
}

/**
 * A database whose first `lockedAttempts` transactions lose the lock at
 * `BEGIN IMMEDIATE`. Records each transaction's statements.
 */
function scriptedDatabase(lockedAttempts: number, openDelayMs = 0, commitDelayMs = 0) {
  const transactions: string[][] = [];
  let remainingLocks = lockedAttempts;
  const db = {
    withExclusiveTransactionAsync: vi.fn(async (task: (txn: SqlExecutor) => Promise<void>) => {
      if (openDelayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, openDelayMs));
      }
      const statements: string[] = [];
      transactions.push(statements);
      const txn = {
        execAsync: vi.fn(async (sql: string) => {
          statements.push(sql);
          if (sql === 'COMMIT' && commitDelayMs > 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, commitDelayMs));
          }
          if (sql.endsWith('BEGIN IMMEDIATE') && remainingLocks > 0) {
            remainingLocks -= 1;
            throw lockError();
          }
        }),
        runAsync: vi.fn(async (sql: string) => {
          statements.push(sql);
          return { changes: 1, lastInsertRowId: 0 };
        }),
        getFirstAsync: vi.fn(async () => null),
        getAllAsync: vi.fn(async () => []),
      } as unknown as SqlExecutor;
      await task(txn);
    }),
  } as unknown as OfflineDatabase;
  return { db, transactions };
}

afterEach(() => {
  setPullWriteSettledReporter(() => {})();
  vi.useRealTimers();
});

describe('runPullWrite (#5851)', () => {
  it('keeps a pull page ahead of the fourth tap even when the first three take over five seconds', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(0);
    const order: string[] = [];
    const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const owner = runPullWrite(db, () => pause(100), { site: 'hold-index' });
    const page = runPullWrite(db, async () => order.push('page'), { site: 'pull-page' });
    const taps = ['first', 'second', 'third', 'fourth'].map((site) =>
      runCoordinatedWrite(db, { site, priority: 'foreground', deadlineMs: Date.now() + 9_000 }, async () => {
        order.push(site);
        await pause(2_000);
      }),
    );

    await vi.advanceTimersByTimeAsync(8_100);
    await Promise.all([owner, page, ...taps]);
    expect(order).toEqual(['first', 'second', 'third', 'page', 'fourth']);
    expect(transactions).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves coverage through a long write and caps SQLite at the remaining write budget', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(0, 250, 100);
    const owner = runCoordinatedWrite(
      db,
      { site: 'tick', priority: 'foreground', deadlineMs: Date.now() + 9_000 },
      () => new Promise<void>((resolve) => setTimeout(resolve, 18_000)),
    );
    const marker = vi.fn(async () => {});
    const coverage = runGuardedPullWrite(db, { site: 'deletions-coverage', canWrite: () => true }, marker);
    await Promise.all([owner, expect(coverage).resolves.toBe(true), vi.advanceTimersByTimeAsync(18_350)]);
    // Setup takes 250 ms. Closing Expo's empty transaction takes another 100 ms.
    expect(transactions).toEqual([[busyTimeout(1750), 'COMMIT', 'PRAGMA busy_timeout = 1650; BEGIN IMMEDIATE']]);
    expect(marker).toHaveBeenCalledOnce();
  });

  it('drops a queued pull at its original deadline without opening a connection or starting a new ladder', async () => {
    vi.useFakeTimers();
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db, transactions } = scriptedDatabase(0);
    const owner = runCoordinatedWrite(
      db,
      { site: 'tick', priority: 'foreground', deadlineMs: Date.now() + 9_000 },
      () => new Promise<void>((resolve) => setTimeout(resolve, 21_000)),
    );
    const expired = expect(runPullWrite(db, async () => {}, { site: 'pull-page' })).rejects.toBeInstanceOf(
      WriteQueueTimeoutError,
    );
    await vi.advanceTimersByTimeAsync(21_000);
    await Promise.all([owner, expired]);
    expect(transactions).toEqual([]);
    expect(reporter).toHaveBeenCalledWith(
      expect.objectContaining({
        site: 'pull-page',
        outcome: 'exhausted',
        lockSource: 'writer_timeout',
        attempts: 1,
        elapsedMs: 20_000,
      }),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('deducts private connection setup time before arming the native lock wait', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(0, 1_250);
    const write = runPullWrite(db, async () => {}, { site: 'pull-page' });
    await vi.advanceTimersByTimeAsync(1_250);
    await write;
    expect(transactions).toEqual([[busyTimeout(3750), 'COMMIT', 'BEGIN IMMEDIATE']]);
  });

  it('never starts a native lock wait after setup exhausts the available time', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(0, 9_000);
    const task = vi.fn(async () => {});
    const expired = expect(runPullWrite(db, task, { site: 'restore', sizing: 'foreground' })).rejects.toBeInstanceOf(
      WriteQueueTimeoutError,
    );
    await vi.advanceTimersByTimeAsync(9_000);
    await expired;
    expect(transactions).toEqual([[]]);
    expect(task).not.toHaveBeenCalled();
  });

  it('admits a tick between pages and rechecks the queued marker guard under BEGIN IMMEDIATE', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(0);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const page = runPullWrite(db, () => pending, { site: 'pull-page' });
    let writable = true;
    const marker = vi.fn(async () => {});
    const canWrite = vi.fn(() => {
      expect(transactions.at(-1)).toEqual([busyTimeout(5000), 'COMMIT', 'BEGIN IMMEDIATE']);
      return writable;
    });
    const coverage = runGuardedPullWrite(db, { site: 'deletions-coverage', canWrite }, marker);
    const tick = runCoordinatedWrite(
      db,
      { site: 'tick', priority: 'foreground', deadlineMs: Date.now() + 2500 },
      async () => {
        expect(transactions).toHaveLength(1);
        writable = false;
      },
    );
    await vi.advanceTimersByTimeAsync(500);
    expect(transactions).toHaveLength(1);
    expect(canWrite).not.toHaveBeenCalled();
    finish();
    await Promise.all([page, tick]);
    await expect(coverage).resolves.toBe(false);
    expect(marker).not.toHaveBeenCalled();
  });

  it('lets another write commit during a deletion page retry delay', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(1);
    const deletions = runPullWrite(db, async () => {}, { site: 'deletions-page' });
    await vi.advanceTimersByTimeAsync(0);
    await runPullWrite(db, async () => {}, { site: 'bootstrap-retry-restore', sizing: 'foreground' });
    expect(transactions).toHaveLength(2);
    expect(transactions[1][0]).toEqual(busyTimeout(2500));
    await vi.advanceTimersByTimeAsync(250);
    await deletions;
    expect(transactions).toHaveLength(3);
  });

  it('returns the task result and stays silent when the first attempt commits', async () => {
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db, transactions } = scriptedDatabase(0);

    await expect(runPullWrite(db, async () => 42, { site: 'test-site' })).resolves.toBe(42);

    expect(transactions).toHaveLength(1);
    expect(reporter).not.toHaveBeenCalled();
  });

  it('reports a contended write once, with its site, when a later attempt recovers it', async () => {
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db, transactions } = scriptedDatabase(1);

    await runPullWrite(db, async (txn) => void (await txn.runAsync('INSERT 1', [])), { site: 'deletions-coverage' });

    expect(transactions).toHaveLength(2);
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(
      expect.objectContaining({
        site: 'deletions-coverage',
        sizing: 'background',
        attempts: 2,
        outcome: 'committed',
        lockSource: 'sqlite',
      }),
    );
  });

  it('leaves the site on the original error when the ladder gives up', async () => {
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db, transactions } = scriptedDatabase(99);

    const failure = await runPullWrite(db, async () => {}, { site: 'scope-complete' }).catch((error: unknown) => error);

    expect(transactions).toHaveLength(3);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('database is locked');
    expect(getSqliteWriteSite(failure)).toBe('scope-complete');
    expect(reporter).toHaveBeenCalledWith(expect.objectContaining({ site: 'scope-complete', outcome: 'exhausted' }));
  });

  it('does not report or tag a task that threw something other than a lost lock', async () => {
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db } = scriptedDatabase(0);
    const abort = new Error('aborted by a guard');

    await expect(
      runPullWrite(
        db,
        async () => {
          throw abort;
        },
        { site: 'pull-page' },
      ),
    ).rejects.toBe(abort);

    expect(reporter).not.toHaveBeenCalled();
    expect(getSqliteWriteSite(abort)).toBeNull();
  });

  it('reports a write that lost attempt 1 and then hit its own abort sentinel as aborted', async () => {
    // The teardown race the event exists for: attempt 1 waits out a removal and
    // loses; attempt 2 finds the scope gone and throws its sentinel. The last
    // error is that sentinel, not a lock, and the report must still go out.
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db } = scriptedDatabase(1);
    const sentinel = new Error('scope torn down');

    await expect(
      runPullWrite(
        db,
        async () => {
          throw sentinel;
        },
        { site: 'deletions-page' },
      ),
    ).rejects.toBe(sentinel);

    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(
      expect.objectContaining({ site: 'deletions-page', attempts: 2, outcome: 'aborted', lockSource: 'sqlite' }),
    );
  });

  it('reports a write whose retry was refused by its guard as refused, not committed', async () => {
    const reporter = vi.fn();
    setPullWriteSettledReporter(reporter);
    const { db } = scriptedDatabase(1);

    const wrote = await runGuardedPullWrite(db, { site: 'scope-complete', canWrite: () => false }, async () => {});

    expect(wrote).toBe(false);
    expect(reporter).toHaveBeenCalledWith(
      expect.objectContaining({ site: 'scope-complete', attempts: 2, outcome: 'refused' }),
    );
  });

  it('sizes a foreground write for the tap: two attempts, 2.5 s then 1.5 s', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(99);

    const failure = expect(
      runPullWrite(db, async () => {}, { site: 'bootstrap-retry-restore', sizing: 'foreground' }),
    ).rejects.toThrow('database is locked');
    await vi.advanceTimersByTimeAsync(150);
    await failure;

    expect(transactions.map((statements) => statements[0])).toEqual([busyTimeout(2500), busyTimeout(1500)]);
  });
});

describe('runGuardedPullWrite (#5851)', () => {
  it('runs the guard after BEGIN IMMEDIATE, on every attempt, and writes nothing once it refuses', async () => {
    vi.useFakeTimers();
    const { db, transactions } = scriptedDatabase(1);
    const canWrite = vi.fn(() => true);
    // The teardown lands while attempt 1 is waiting for the lock it then loses.
    canWrite.mockImplementationOnce(() => false);
    const task = vi.fn(async (txn: SqlExecutor) => void (await txn.runAsync('INSERT marker', [])));

    const write = runGuardedPullWrite(db, { site: 'scope-complete', canWrite: () => canWrite() }, task);
    await vi.advanceTimersByTimeAsync(250);
    const wrote = await write;

    // Attempt 1 lost the lock before the guard ran; attempt 2 took it, asked, and was refused.
    expect(transactions).toHaveLength(2);
    expect(transactions[1]).toEqual([busyTimeout(5000), 'COMMIT', 'BEGIN IMMEDIATE']);
    expect(canWrite).toHaveBeenCalledTimes(1);
    expect(task).not.toHaveBeenCalled();
    expect(wrote).toBe(false);
  });

  it('resolves true once the task committed', async () => {
    const { db } = scriptedDatabase(0);

    await expect(
      runGuardedPullWrite(db, { site: 'user-data-complete', canWrite: () => true }, async () => {}),
    ).resolves.toBe(true);
  });
});
