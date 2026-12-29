import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SqlExecutor } from '../../database';
import {
  hasLostHold,
  resetBackgroundGuardForTests,
  setBackgrounded,
  setBackgroundHold,
} from '../../mutation-queue/background-guard';
import { HoldEndedError, INTERRUPT_AGAIN_MS, stopWithHold } from '../stop-with-hold';

let interruptSync: ReturnType<typeof vi.fn<() => void>>;
/** Ends the statement that is in flight. */
let settle: (error?: Error) => void;
let connection: SqlExecutor;

beforeEach(() => {
  vi.useFakeTimers();
  resetBackgroundGuardForTests();
  setBackgroundHold(new Set(['kilter:1:5']));
  setBackgrounded(true);
  interruptSync = vi.fn<() => void>();
  const execAsync = () =>
    new Promise<void>((resolve, reject) => {
      settle = (error) => (error ? reject(error) : resolve());
    });
  connection = { execAsync, interruptSync } as unknown as SqlExecutor;
});
afterEach(() => {
  resetBackgroundGuardForTests();
  vi.useRealTimers();
});

const run = (task: (guarded: SqlExecutor) => Promise<void> = (guarded) => guarded.execAsync('PRAGMA quick_check')) =>
  stopWithHold(connection, () => hasLostHold(), task);

it('interrupts again until a statement that had not begun is over', async () => {
  const work = run();
  const outcome = expect(work).rejects.toBeInstanceOf(HoldEndedError);
  expect(vi.getTimerCount()).toBe(0);
  setBackgroundHold(null);
  expect(interruptSync).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(INTERRUPT_AGAIN_MS * 3);
  expect(interruptSync).toHaveBeenCalledTimes(4);
  settle(new Error('interrupted'));
  await outcome;
  expect(vi.getTimerCount()).toBe(0);
});

it('never interrupts the ROLLBACK that follows', async () => {
  const work = run(async (guarded) => {
    try {
      await guarded.execAsync('INSERT');
    } catch {
      await guarded.execAsync('ROLLBACK');
    }
  });
  const outcome = expect(work).rejects.toBeInstanceOf(HoldEndedError);
  setBackgroundHold(null);
  settle(new Error('interrupted'));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
  settle();
  await outcome;
  expect(interruptSync).toHaveBeenCalledTimes(1);
});

it('leaves no timer when the statement ends by itself, or the connection refuses', async () => {
  interruptSync.mockImplementation(() => {
    throw new Error('closed');
  });
  const work = run();
  const outcome = expect(work).rejects.toBeInstanceOf(HoldEndedError);
  setBackgroundHold(null);
  expect(() => vi.advanceTimersByTime(INTERRUPT_AGAIN_MS)).not.toThrow();
  settle();
  await outcome;
  expect(vi.getTimerCount()).toBe(0);
});
