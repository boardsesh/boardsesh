import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));

import { MOVED_WAIT_MS, mayScan, readOnOneDevice, stopWhenAway, type AwayIO } from '../scan-away';

function phone(state: 'active' | 'inactive' | 'background' = 'active', keptRunning = false) {
  const now = { state, keptRunning };
  const listeners = new Set<(appState?: string) => void>();
  const io: AwayIO = {
    isActive: () => now.state === 'active',
    isBackground: () => now.state === 'background',
    isKeptRunning: () => now.keptRunning,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const tell = (appState?: string) => listeners.forEach((listener) => listener(appState));
  return {
    io,
    listeners,
    go: (next: typeof now.state) => {
      now.state = next;
      tell(next);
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

  it('reads a video again only when native says the app moved under it, and the app did move', async () => {
    const { io, go, listeners } = phone('active', true);
    const { reads, read } = slowReads();
    const reading = readOnOneDevice(read, new AbortController().signal, io);
    await settle();
    // The JavaScript side guesses nothing: going behind leaves the read to native.
    go('background');
    expect(reads[0]?.signal.aborted).toBe(false);
    reads[0]?.finish('moved');
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    // Started behind: finished there, also when the climber is back.
    go('active');
    reads[1]?.finish('read behind');
    await expect(reading).resolves.toBe('read behind');
    expect(listeners.size).toBe(0);
  });

  it('cannot go round again without the app changing state again', async () => {
    vi.useFakeTimers();
    try {
      const { io } = phone('background', true);
      const { reads, read } = slowReads();
      const reading = readOnOneDevice(read, new AbortController().signal, io);
      await settle();
      reads[0]?.finish('moved');
      await vi.advanceTimersByTimeAsync(MOVED_WAIT_MS);
      await expect(reading).resolves.toBe('moved');
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits a moment for the app’s own word when native says so first', async () => {
    vi.useFakeTimers();
    try {
      const { io, go } = phone('active', true);
      const { reads, read } = slowReads();
      const reading = readOnOneDevice(read, new AbortController().signal, io);
      await settle();
      reads[0]?.finish('moved');
      await vi.advanceTimersByTimeAsync(MOVED_WAIT_MS / 2);
      go('background');
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      reads[1]?.finish('read behind');
      await expect(reading).resolves.toBe('read behind');
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses when the app moved and the system does not keep it running', async () => {
    const { io, go } = phone('active', false);
    const { reads, read } = slowReads();
    const reading = readOnOneDevice(read, new AbortController().signal, io);
    await settle();
    go('background');
    reads[0]?.finish('moved');
    await expect(reading).resolves.toBe('moved');
    expect(read).toHaveBeenCalledTimes(1);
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

  it('gives nothing when the run stops', async () => {
    const stopped = phone();
    const first = slowReads();
    const run = new AbortController();
    const reading = readOnOneDevice(first.read, run.signal, stopped.io);
    await settle();
    run.abort();
    await expect(reading).resolves.toBeUndefined();
  });
});
