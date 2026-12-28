// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import type { ReviewClip } from '../review';
import { scanRun, type ScanEnd, type ScanNow } from '../scan-run';
import type { Archive } from '../use-archive';
import { useEndingScan } from '../use-ending-scan';

// The check of how videos end with the phone locked: it goes on while the system keeps the app running.

const { native, phone, work } = vi.hoisted(() => ({
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<() => Promise<EndingReading>>(),
  },
  phone: {
    currentState: 'active',
    listeners: new Set<(state: string) => void>(),
    addEventListener(_: string, listener: (state: string) => void) {
      phone.listeners.add(listener);
      return { remove: () => phone.listeners.delete(listener) };
    },
    go(state: string) {
      phone.currentState = state;
      phone.listeners.forEach((listener) => listener(state));
    },
  },
  work: {
    running: false,
    listeners: new Set<() => void>(),
    set(isRunning: boolean) {
      work.running = isRunning;
      work.listeners.forEach((listener) => listener());
    },
  },
}));
vi.mock('react-native', () => ({ AppState: phone, Platform: { OS: 'ios' } }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
vi.mock('../../../../modules/background-work/src/index', () => ({
  isRunning: () => work.running,
  onRunningChange: (listener: () => void) => {
    work.listeners.add(listener);
    return () => work.listeners.delete(listener);
  },
}));

const clip = (id: string): ReviewClip => ({
  id,
  outcome: null,
  durationMs: 20_000,
  addedAt: 1,
  filmedMs: null,
  project: null,
  bytes: 1000,
  width: 540,
  height: 960,
});
const archive = { current: () => true, key: 'current', uri: () => 'file:///movie.mp4' } as unknown as Archive;
const clips = [clip('a'), clip('b')];

const seen: { progress: ScanNow[]; ends: ScanEnd[] } = { progress: [], ends: [] };
let stopHearing: (() => void)[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  phone.currentState = 'active';
  work.running = false;
  seen.progress = [];
  seen.ends = [];
  stopHearing = [
    scanRun.subscribe(() => {
      const now = scanRun.now();
      if (now) {
        seen.progress.push(now);
      }
    }),
    scanRun.onEnded((end) => seen.ends.push(end)),
  ];
});
afterEach(() => {
  cleanup();
  stopHearing.forEach((stop) => stop());
});

describe('checking how videos end with the app away', () => {
  it('goes on behind while the system keeps the app running, reading a video again that was cut off', async () => {
    const first = Promise.withResolvers<EndingReading>();
    native.reviewEnding
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ anchorMs: 15_000, rank: 0.95 })
      .mockResolvedValueOnce({});
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    expect(seen.progress.at(-1)).toEqual({ checked: 0, total: 2 });
    work.set(true);
    act(() => phone.go('background'));
    // Started in front: stopped and read again behind, so one processor reads all of it.
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    await act(async () => {
      first.resolve({ unavailable: 1 });
      await job;
    });
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'a', 'b'].map((id) => ['token', 'current', id]));
    expect(result.current).toMatchObject({ running: false, checked: 2, total: 2 });
    expect(seen.ends).toEqual([{ finished: true, checked: 2, likely: 1 }]);
  });

  it('stops as it always did when the app leaves without the system keeping it running', async () => {
    const reading = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(reading.promise);
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    act(() => phone.go('background'));
    await act(async () => {
      reading.resolve({ anchorMs: 15_000, rank: 0.95 });
      await job;
    });
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ running: false, checked: 0 });
    expect(seen.ends).toEqual([{ finished: false, checked: 0, likely: 0 }]);
  });

  it('stops behind once the system lets the app go, and waits for the climber', async () => {
    const cutOff = Promise.withResolvers<EndingReading>();
    const again = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(cutOff.promise).mockReturnValueOnce(again.promise);
    work.running = true;
    phone.currentState = 'background';
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    // A check only starts from a tap in front.
    await act(async () => result.current?.start());
    expect(native.reviewEnding).not.toHaveBeenCalled();
    phone.currentState = 'active';
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    act(() => phone.go('background'));
    await act(async () => cutOff.resolve({ unavailable: 1 }));
    expect(native.reviewEnding).toHaveBeenCalledTimes(2);
    act(() => work.set(false));
    await act(async () => {
      again.resolve({ anchorMs: 15_000, rank: 0.95 });
      await job;
    });
    expect(native.reviewEnding).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ running: false, checked: 0, total: 2 });
    expect(seen.ends.at(-1)).toEqual({ finished: false, checked: 0, likely: 0 });
  });

  it('never counts a check that paused for heat as gone through, also on its last video', async () => {
    native.reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce({ unavailable: 1, cooling: 1 });
    work.running = true;
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ running: false, cooling: true, checked: 1, total: 2 });
    expect(seen.ends).toEqual([{ finished: false, checked: 1, likely: 0 }]);
  });

  it('says that nothing runs when the review closes mid-check', () => {
    native.reviewEnding.mockReturnValueOnce(new Promise(() => {}));
    const { result, unmount } = renderHook(() => useEndingScan(archive, clips, true));
    act(() => {
      void result.current?.start();
    });
    unmount();
    expect(scanRun.now()).toBeNull();
    expect(seen.ends).toEqual([{ finished: false, checked: 0, likely: 0 }]);
  });
});
