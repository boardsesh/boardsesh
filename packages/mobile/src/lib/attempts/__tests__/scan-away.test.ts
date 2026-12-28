import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active' }, Platform: { OS: 'ios' } }));

import { mayScan, readOnOneDevice, stopWhenAway, type AwayIO } from '../scan-away';

function phone(state: 'active' | 'inactive' | 'background' = 'active', keptRunning = false) {
  const now = { state, keptRunning };
  const listeners = new Set<() => void>();
  const io: AwayIO = {
    isActive: () => now.state === 'active',
    isBackground: () => now.state === 'background',
    isKeptRunning: () => now.keptRunning,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const tell = () => listeners.forEach((listener) => listener());
  return {
    io,
    listeners,
    go: (next: typeof now.state) => {
      now.state = next;
      tell();
    },
    keep: (isKept: boolean) => {
      now.keptRunning = isKept;
      tell();
    },
  };
}

/** A read that waits until it is let go, or stopped. */
function slowReads() {
  const reads: { signal: AbortSignal; finish: (value: string) => void }[] = [];
  const read = vi.fn(
    (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        reads.push({ signal, finish: resolve });
        signal.addEventListener('abort', () => resolve('cut off'));
      }),
  );
  return { reads, read };
}

const settle = async () => {
  for (let tick = 0; tick < 5; tick += 1) {
    await Promise.resolve();
  }
};

describe('checking how videos end with the app away', () => {
  it('goes on in front, and behind only while the system keeps the app running', () => {
    expect(mayScan(phone('active').io)).toBe(true);
    expect(mayScan(phone('inactive').io)).toBe(false);
    expect(mayScan(phone('background').io)).toBe(false);
    expect(mayScan(phone('background', true).io)).toBe(true);
  });

  it('stops the check when it may not go on, and when the system lets the app go', () => {
    const { io, go, keep } = phone('active', true);
    const stop = vi.fn();
    const stopHearing = stopWhenAway(stop, io);
    go('background');
    expect(stop).not.toHaveBeenCalled();
    keep(false);
    expect(stop).toHaveBeenCalledTimes(1);
    stopHearing();
  });

  it('reads a video again from the start when the app leaves during its read, so it is read on one processor', async () => {
    const { io, go, listeners } = phone('active', true);
    const { reads, read } = slowReads();
    const run = new AbortController();
    const reading = readOnOneDevice(read, run.signal, io);
    await settle();
    go('inactive');
    expect(reads[0]?.signal.aborted).toBe(false);
    go('background');
    expect(reads[0]?.signal.aborted).toBe(true);
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    // Started behind: finished there, also when the climber is back.
    go('active');
    expect(reads[1]?.signal.aborted).toBe(false);
    reads[1]?.finish('read behind');
    await expect(reading).resolves.toBe('read behind');
    expect(listeners.size).toBe(0);
  });

  it('keeps a read that finishes in front', async () => {
    const { io } = phone();
    const { reads, read } = slowReads();
    const reading = readOnOneDevice(read, new AbortController().signal, io);
    await settle();
    reads[0]?.finish('read in front');
    await expect(reading).resolves.toBe('read in front');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('gives nothing when the run stops, or the app leaves without the system keeping it running', async () => {
    const stopped = phone();
    const first = slowReads();
    const run = new AbortController();
    const reading = readOnOneDevice(first.read, run.signal, stopped.io);
    await settle();
    run.abort();
    await expect(reading).resolves.toBe('cut off');

    const left = phone('active', false);
    const second = slowReads();
    const away = readOnOneDevice(second.read, new AbortController().signal, left.io);
    await settle();
    left.go('background');
    await expect(away).resolves.toBeUndefined();
    expect(second.read).toHaveBeenCalledTimes(1);
  });
});
