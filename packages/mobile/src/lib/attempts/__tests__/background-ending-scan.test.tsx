// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { endingScan } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { acceptedReadings, readClips } from '../review-groups';
import { scanRun, type ScanEnd, type ScanNow } from '../scan-run';
import type { Archive } from '../use-archive';
import { useEndingScan } from '../use-ending-scan';
import { clip as linked, phone as photos } from './ending-phone';

// The check of how videos end with the phone locked: it goes on while the system keeps the app running.

const { native, phone, work } = vi.hoisted(() => ({
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<() => Promise<EndingReading>>(),
    reviewOpenEnding: vi.fn<() => Promise<EndingReading>>(),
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
    /** The check is on the shared card. */
    running: false,
    /** The check asked and the system has not answered. */
    beginning: false,
    listeners: new Set<() => void>(),
    set(isRunning: boolean, isBeginning = false) {
      work.running = isRunning;
      work.beginning = isBeginning;
      work.listeners.forEach((listener) => listener());
    },
  },
}));
vi.mock('react-native', () => ({ AppState: phone }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
vi.mock('../../background-work/shared-work', () => ({
  scanWork: {
    isOnCard: () => work.running,
    isBeginning: () => work.beginning,
    onCardChange: (listener: () => void) => {
      work.listeners.add(listener);
      return () => work.listeners.delete(listener);
    },
  },
}));
/** Native stopped a read that started in front when the app went behind (`PoseCompute.swift`). */
const MOVED: EndingReading = { unavailable: 1, movedAway: 1, device: 0 } as EndingReading;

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
  vi.resetAllMocks();
  phone.currentState = 'active';
  work.running = false;
  work.beginning = false;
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
  endingScan.forget();
  stopHearing.forEach((stop) => stop());
});

describe('checking how videos end with the app away', () => {
  it.each(['expired', 'refused', 'no card', 'stop', 'preview'])(
    'keeps a posting reminder only for the logged send being read when stopped (%s)',
    async (reason) => {
      const current = Promise.withResolvers<EndingReading>();
      const verified = { anchorMs: 15_000, rank: 0.95 };
      const videos = ['first', 'current', 'next'].map((id) => ({ ...clip(id), project: linked.project }));
      const logs = new Map(videos.map(({ id }) => [id, { source: 'log', outcome: 'send' } as const]));
      native.reviewEnding
        .mockResolvedValueOnce(verified)
        .mockReturnValueOnce(current.promise)
        .mockResolvedValueOnce(verified)
        .mockResolvedValueOnce(verified);
      const { result, rerender } = renderHook((enabled: boolean) => useEndingScan(archive, videos, enabled, logs), {
        initialProps: true,
      });
      const saved = () => {
        const { defaults, hints } = result.current!;
        return acceptedReadings(readClips(videos, new Map(), defaults, hints));
      };
      let job: Promise<void> | undefined;
      await act(async () => {
        job = result.current?.start();
      });
      expect(native.reviewEnding).toHaveBeenCalledTimes(2);
      act(() => {
        if (reason === 'preview') {
          rerender(false);
          return;
        }
        if (reason === 'stop') {
          result.current?.stop();
          return;
        }
        work.set(reason === 'expired', reason === 'refused');
        phone.go('background');
        work.set(false);
      });
      if (reason === 'preview') {
        rerender(true);
      }
      // Save is available even before the old native operation has settled.
      expect(saved().get('current')).toMatchObject({ outcome: 'send', checkFinishBeforePost: true });
      expect(saved().get('first')?.checkFinishBeforePost).toBeUndefined();
      expect(saved().get('next')?.checkFinishBeforePost).toBeUndefined();
      expect(result.current).toMatchObject({ checked: 1, interrupted: true, running: false, skipped: 0 });
      expect(seen.ends).toEqual([{ finished: false, checked: 1, likely: 0 }]);
      act(() => phone.go('active'));
      await act(async () => result.current?.start());
      expect(native.reviewEnding.mock.calls.map((call) => call.at(-1))).toEqual([
        'first',
        'current',
        'current',
        'next',
      ]);
      await act(async () => {
        current.resolve({ anchorMs: 7000, rank: 0.1 });
        await job;
      });
      expect(result.current).toMatchObject({ checked: 3, interrupted: false });
      expect(saved().get('current')?.checkFinishBeforePost).toBeUndefined();
    },
  );

  it('discards the in-flight read instead of pausing a different archive with the same clip ID', async () => {
    const pending = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(pending.promise);
    const items = [{ ...clip('overlap'), project: linked.project }];
    const logs = new Map([['overlap', { source: 'log', outcome: 'send' } as const]]);
    const { result, rerender } = renderHook(({ owner, enabled }) => useEndingScan(owner, items, enabled, logs), {
      initialProps: { owner: archive, enabled: true },
    });
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    const { archive: owner } = photos();
    rerender({ owner, enabled: false });
    rerender({ owner, enabled: true });
    await act(async () => {
      pending.resolve({});
      await job;
    });
    expect(native.cancelEnding).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({ checked: 0, interrupted: false, running: false });
    expect(result.current?.hints.size).toBe(0);
    expect(result.current?.defaults).toEqual(logs);
  });

  it('ties the pause to the current Photos edit even while the file is opening', async () => {
    const { mount, openVideo, release, read, row } = photos();
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof openVideo>['opened']>>();
    openVideo.mockReturnValueOnce({ opened: pending.promise, release });
    const { result, rerender } = mount();
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    act(() => phone.go('background'));
    expect(release).toHaveBeenCalledOnce();
    expect(result.current?.hints.get(linked.id)).toEqual({ priority: 'check' });
    expect(result.current?.trims).toBeUndefined();
    row.libraryLink = 'replacement';
    rerender([read()]);
    await act(async () => {
      pending.resolve({ uri: 'old', durationMs: linked.durationMs, isCopy: false });
      await job;
    });
    expect(native.reviewOpenEnding).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ checked: 0, interrupted: false });
    expect(result.current?.hints.size).toBe(0);
  });

  it('preserves a second-person warning when iOS stops a retry on a logged attempt', async () => {
    const pending = Promise.withResolvers<EndingReading>();
    const { mount, read } = photos();
    const item = read();
    native.reviewOpenEnding
      .mockResolvedValueOnce({ unavailable: 1, reviewOnlyInterrupted: 1 })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ anchorMs: 15_000, rank: 0.1 });
    const { result } = mount([item], 'try');
    await act(async () => result.current?.start());
    let retry: Promise<void> | undefined;
    await act(async () => {
      retry = result.current?.start();
    });
    expect(native.reviewOpenEnding).toHaveBeenCalledTimes(2);
    act(() => phone.go('background'));
    expect(result.current?.defaults.size).toBe(0);
    await act(async () => {
      pending.resolve({ anchorMs: 15_000, rank: 0.97, trimStartMs: 0, trimEndMs: 17_000 });
      await retry;
    });
    act(() => phone.go('active'));
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 1, interrupted: false, trims: undefined });
    expect(result.current?.hints.get(item.id)).toEqual({ priority: 'check', needsConfirmation: true });
    expect(result.current?.defaults.size).toBe(0);
  });

  it('goes on behind while the system keeps the app running, reading a video again that was cut off', async () => {
    const first = Promise.withResolvers<EndingReading>();
    native.reviewEnding
      .mockReturnValueOnce(first.promise)
      // Which processor read it rides beside the reading and is taken off before anything counts its fields.
      .mockResolvedValueOnce({ anchorMs: 15_000, rank: 0.95, device: 1 } as EndingReading)
      .mockResolvedValueOnce({ device: 1 } as EndingReading);
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    expect(seen.progress.at(-1)).toEqual({ checked: 0, total: 2 });
    work.set(true);
    act(() => phone.go('background'));
    // Started in front: native stops it and says so, and it is read again behind, on one processor.
    expect(native.cancelEnding).not.toHaveBeenCalled();
    await act(async () => {
      first.resolve(MOVED);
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
    await act(async () => cutOff.resolve(MOVED));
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

  it('goes on while the system has not answered yet, and stops if it says no', async () => {
    const reading = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(reading.promise);
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    act(() => work.set(false, true));
    act(() => phone.go('background'));
    expect(result.current?.running).toBe(true);
    act(() => work.set(false, false));
    await act(async () => {
      reading.resolve({ anchorMs: 15_000, rank: 0.95 });
      await job;
    });
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ running: false, checked: 0 });
  });

  it('never counts a check that paused for heat as gone through, also on its last video', async () => {
    native.reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce({ unavailable: 1, cooling: 1 });
    work.running = true;
    const { result } = renderHook(() => useEndingScan(archive, clips, true));
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ running: false, cooling: true, checked: 1, total: 2 });
    expect(seen.ends).toEqual([{ finished: false, checked: 1, likely: 0 }]);
  });

  it('goes on when the review closes mid-check, and says how it ended', async () => {
    const first = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ anchorMs: 15_000, rank: 0.95 });
    const { result, unmount } = renderHook(() => useEndingScan(archive, clips, true));
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    unmount();
    expect(scanRun.now()).toEqual({ checked: 0, total: 2 });
    expect(native.cancelEnding).not.toHaveBeenCalled();
    first.resolve({});
    await job;
    expect(scanRun.now()).toBeNull();
    expect(seen.ends).toEqual([{ finished: true, checked: 2, likely: 1 }]);
  });
});
