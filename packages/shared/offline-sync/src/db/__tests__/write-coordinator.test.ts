import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfflineDatabase } from '../../database';
import { classifySqliteLockError, WriteQueueTimeoutError } from '../lock-errors';
import { runCoordinatedWrite, setWriteContentionReporter } from '../write-coordinator';

function options(site: string, priority: 'foreground' | 'background' = 'background') {
  return { site, priority, deadlineMs: Date.now() + 9000 };
}

function holdWriter(db: OfflineDatabase) {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const done = runCoordinatedWrite(db, options('snapshot-import'), () => pending);
  return { finish, done };
}

describe('offline write coordinator', () => {
  // The coordinator uses handle identity only. SQL belongs to the caller.
  let db: OfflineDatabase;
  beforeEach(() => {
    db = {} as OfflineDatabase;
    vi.useFakeTimers();
  });
  afterEach(() => {
    setWriteContentionReporter(() => {})();
    vi.useRealTimers();
  });

  it('admits each lane in order and gives a waiting page a turn after three interactive writes', async () => {
    const owner = holdWriter(db);
    const order: string[] = [];
    const write = (site: string, priority?: 'foreground' | 'background') =>
      runCoordinatedWrite(db, options(site, priority), async () => order.push(site));
    const writes = [
      write('page'),
      write('deletions'),
      write('tick', 'foreground'),
      write('follow', 'foreground'),
      write('favorite', 'foreground'),
      write('climb', 'foreground'),
    ];
    expect(order).toEqual([]);
    owner.finish();
    await Promise.all([owner.done, ...writes]);
    expect(order).toEqual(['tick', 'follow', 'favorite', 'page', 'climb', 'deletions']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['foreground', 'background'] as const)(
    'ignores expired %s waiters when counting turns after suspension',
    async (priority) => {
      const owner = holdWriter(db);
      const order: string[] = [];
      const expired = runCoordinatedWrite(db, { ...options('expired', priority), timeoutMs: 100 }, async () => {
        order.push('expired');
      });
      const rejected = expect(expired).rejects.toBeInstanceOf(WriteQueueTimeoutError);
      // Advancing wall time alone models a suspended app whose timers have
      // not run yet. The expired request is still first in its lane.
      vi.setSystemTime(Date.now() + 100);
      const page = runCoordinatedWrite(db, options('page'), async () => order.push('page'));
      const ticks = ['first', 'second', 'third', 'fourth'].map((site) =>
        runCoordinatedWrite(db, options(site, 'foreground'), async () => order.push(site)),
      );
      owner.finish();
      await Promise.all([owner.done, rejected, page, ...ticks]);
      expect(order).toEqual(['first', 'second', 'third', 'page', 'fourth']);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('keeps independent handles available and never preempts an active transaction', async () => {
    const owner = holdWriter(db);
    const independent = {} as OfflineDatabase;
    await expect(runCoordinatedWrite(independent, options('page'), async () => 42)).resolves.toBe(42);
    await vi.advanceTimersByTimeAsync(10_000);
    const task = vi.fn(async () => {});
    const next = runCoordinatedWrite(db, options('tick', 'foreground'), task);
    expect(task).not.toHaveBeenCalled();
    owner.finish();
    await Promise.all([owner.done, next]);
    expect(task).toHaveBeenCalledOnce();
  });

  it('propagates the original error and releases after a failed transaction', async () => {
    const failure = new Error('commit failed');
    const failed = runCoordinatedWrite(db, options('page'), async () => {
      throw failure;
    });
    const next = runCoordinatedWrite(db, options('tick', 'foreground'), async () => 'saved');
    await expect(failed).rejects.toBe(failure);
    await expect(next).resolves.toBe('saved');
  });

  it('charges queue time to the attempt and reports the first owner even across handoffs', async () => {
    const reporter = vi.fn(() => {
      throw new Error('telemetry unavailable');
    });
    setWriteContentionReporter(reporter);
    const owner = holdWriter(db);
    vi.advanceTimersByTime(50);
    const page = runCoordinatedWrite(db, { ...options('page'), timeoutMs: 5000 }, async (remainingMs) => remainingMs);
    const tick = runCoordinatedWrite(db, options('tick', 'foreground'), async () => vi.advanceTimersByTime(300));
    vi.advanceTimersByTime(100);
    owner.finish();
    await Promise.all([owner.done, tick]);
    await expect(page).resolves.toBe(4600);
    expect(reporter).toHaveBeenCalledOnce();
    expect(reporter).toHaveBeenCalledWith({
      site: 'page',
      priority: 'background',
      ownerSite: 'snapshot-import',
      ownerHeldMs: 150,
      waitMs: 400,
      outcome: 'acquired',
    });
  });

  it('unlinks expired waiters and treats the timeout as retryable without inventing a SQLite code', async () => {
    const reporter = vi.fn();
    setWriteContentionReporter(reporter);
    const owner = holdWriter(db);
    const task = vi.fn(async () => {});
    const tick = runCoordinatedWrite(
      db,
      { ...options('tick', 'foreground'), deadlineMs: Date.now() + 50, timeoutMs: 2500 },
      task,
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(50);
    const failure = await tick;
    expect(failure).toBeInstanceOf(WriteQueueTimeoutError);
    expect(classifySqliteLockError(failure)).toEqual({ locked: true, code: null });
    expect(reporter).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'expired', waitMs: 50, ownerHeldMs: 50 }));
    owner.finish();
    await owner.done;
    await runCoordinatedWrite(db, options('page'), async () => {});
    expect(task).not.toHaveBeenCalled();
  });

  it('rechecks the deadline on handoff even when the timeout callback has not fired', async () => {
    const owner = holdWriter(db);
    const task = vi.fn(async () => {});
    const tick = runCoordinatedWrite(db, { ...options('tick', 'foreground'), timeoutMs: 1000 }, task);
    vi.setSystemTime(Date.now() + 1000);
    const page = runCoordinatedWrite(db, options('page'), async () => 'committed');
    owner.finish();
    await owner.done;
    await expect(tick).rejects.toBeInstanceOf(WriteQueueTimeoutError);
    await expect(page).resolves.toBe('committed');
    expect(task).not.toHaveBeenCalled();
  });

  it('does not open a transaction for an already spent budget', async () => {
    const task = vi.fn(async () => {});
    await expect(
      runCoordinatedWrite(db, { ...options('fallback', 'foreground'), deadlineMs: Date.now() }, task),
    ).rejects.toBeInstanceOf(WriteQueueTimeoutError);
    expect(task).not.toHaveBeenCalled();
  });
});
