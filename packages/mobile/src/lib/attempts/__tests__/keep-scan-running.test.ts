import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkHandle } from '../../background-work/share-work';
import { NOTICE_MS } from '../../background-work/settle-within';
import { FIRST_VIDEO_MS, keepScanRunning, scanFraction } from '../keep-scan-running';
import { scanRun, type ScanEnd } from '../scan-run';

function phone(notified?: () => void | Promise<void>) {
  const clock = { at: 0, ticks: new Set<() => void>() };
  const app = { state: 'active' as 'active' | 'inactive' | 'background', listeners: new Set<() => void>() };
  const expired = new Set<Parameters<WorkHandle['onExpired']>[0]>();
  let answer: (isBegun: boolean) => void = () => {};
  const work = {
    isAvailable: vi.fn(() => true),
    begin: vi.fn<WorkHandle['begin']>(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    ),
    update: vi.fn<WorkHandle['update']>(),
    end: vi.fn<WorkHandle['end']>(),
    onExpired: (listener: Parameters<WorkHandle['onExpired']>[0]) => {
      expired.add(listener);
      return () => expired.delete(listener);
    },
  };
  const notify = vi.fn<(end: ScanEnd) => void | Promise<void>>(() => notified?.());
  const stop = keepScanRunning({
    work,
    scan: scanRun,
    app: {
      isFront: () => app.state === 'active',
      isAway: () => app.state === 'background',
      subscribe: (listener) => {
        app.listeners.add(listener);
        return () => app.listeners.delete(listener);
      },
    },
    words: ({ checked, total }) => ({ title: 'Checking your videos', subtitle: `${checked} of ${total} checked` }),
    notify,
    clock: {
      now: () => clock.at,
      every: (_, tick) => {
        clock.ticks.add(tick);
        return () => clock.ticks.delete(tick);
      },
    },
  });
  return {
    work,
    notify,
    stop,
    /** Time goes on by `ms`, and the card's timer hears it. */
    wait: (ms: number) => {
      clock.at += ms;
      clock.ticks.forEach((tick) => tick());
    },
    ticking: () => clock.ticks.size,
    answer: async (isBegun: boolean) => {
      answer(isBegun);
      await Promise.resolve();
      await Promise.resolve();
    },
    go: (state: typeof app.state) => {
      app.state = state;
      app.listeners.forEach((listener) => listener());
    },
    expire: () => expired.forEach((listener) => listener('system')),
  };
}

let running: symbol | null = null;
beforeEach(() => {
  if (running) {
    scanRun.end(running, { finished: false, checked: 0, likely: 0 });
    running = null;
  }
});
const tap = (checked = 0, total = 12) => (running = scanRun.begin({ checked, total }));

describe('the card while the phone checks how videos end', () => {
  it('counts the videos checked', () => {
    expect(scanFraction({ checked: 3, total: 12 })).toBe(0.25);
    expect(scanFraction({ checked: 0, total: 0 })).toBe(0);
    expect(scanFraction({ checked: 13, total: 12 })).toBe(1);
  });

  it('moves within a video by the time one takes, and stops short of the next whole one', () => {
    expect(scanFraction({ checked: 0, total: 10 }, FIRST_VIDEO_MS / 2)).toBe(0.05);
    expect(scanFraction({ checked: 0, total: 10 }, FIRST_VIDEO_MS * 5)).toBe(0.09);
    expect(scanFraction({ checked: 3, total: 10 }, 5_000, 10_000)).toBe(0.35);
    // Every video read: nothing left to estimate.
    expect(scanFraction({ checked: 10, total: 10 }, 5_000)).toBe(1);
  });

  it('never goes back on the card while it estimates', async () => {
    const { work, answer, go, wait, ticking, stop } = phone();
    const run = tap(0, 4);
    await answer(true);
    go('background');
    for (let video = 0; video < 4; video += 1) {
      for (let second = 0; second < 40; second += 1) {
        wait(1000);
      }
      scanRun.progress(run, { checked: video + 1, total: 4 });
    }
    const shown = work.update.mock.calls.map(([card]) => card.fraction);
    expect(shown.length).toBeGreaterThan(8);
    expect(shown).toEqual([...shown].sort((first, second) => first - second));
    expect(shown.at(-1)).toBe(1);
    // A whole video is reached only by a read: 0.225 is as far as the first one's estimate goes.
    expect(shown.filter((fraction) => fraction < 0.25).at(-1)).toBe(0.225);
    scanRun.end(run, { finished: true, checked: 4, likely: 0 });
    running = null;
    expect(ticking()).toBe(0);
    stop();
  });

  it('releases a late grant if an automatic import has replaced the tapped scan', async () => {
    const { work, answer, ticking, stop } = phone();
    const tapped = tap();
    scanRun.end(tapped, { finished: false, checked: 0, likely: 0 });
    running = scanRun.begin({ checked: 0, total: 1, isByItself: true });
    await answer(true);
    expect(work.end).toHaveBeenCalledExactlyOnceWith(false);
    expect(work.update).not.toHaveBeenCalled();
    expect(ticking()).toBe(0);
    stop();
  });

  it('is not asked for when an import goes on with its check by itself', async () => {
    const { work, go, stop } = phone();
    running = scanRun.begin({ checked: 3, total: 12, isByItself: true });
    scanRun.progress(running, { checked: 4, total: 12 });
    go('background');
    go('active');
    expect(work.begin).not.toHaveBeenCalled();
    scanRun.end(running, { finished: false, checked: 4, likely: 0 });
    tap(4);
    expect(work.begin).toHaveBeenCalledOnce();
    stop();
  });

  it('lets the app go once the phone has the message, or after three seconds', async () => {
    let deliver = () => {};
    const answered = phone(() => new Promise<void>((resolve) => (deliver = resolve)));
    const run = tap();
    await answered.answer(true);
    answered.go('background');
    scanRun.end(run, { finished: true, checked: 12, likely: 2 });
    running = null;
    expect(answered.notify).toHaveBeenCalled();
    await Promise.resolve();
    expect(answered.work.end).not.toHaveBeenCalled();
    deliver();
    await vi.waitFor(() => expect(answered.work.end).toHaveBeenCalledWith(true));
    answered.stop();

    vi.useFakeTimers();
    try {
      const silent = phone(() => new Promise<void>(() => {}));
      const second = tap();
      await silent.answer(true);
      silent.go('background');
      scanRun.end(second, { finished: true, checked: 12, likely: 0 });
      running = null;
      await vi.advanceTimersByTimeAsync(NOTICE_MS - 1);
      expect(silent.work.end).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(silent.work.end).toHaveBeenCalledWith(true);
      silent.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the card when a tap starts a check, follows it and ends it as done', async () => {
    const { work, notify, answer, go, stop } = phone();
    const run = tap();
    expect(work.begin).toHaveBeenCalledWith({
      title: 'Checking your videos',
      subtitle: '0 of 12 checked',
      tapUrl: 'com.boardsesh.app://my-attempts',
    });
    await answer(true);
    go('background');
    scanRun.progress(run, { checked: 3, total: 12 });
    expect(work.update).toHaveBeenLastCalledWith({
      fraction: 0.25,
      title: 'Checking your videos',
      subtitle: '3 of 12 checked',
    });
    scanRun.end(run, { finished: true, checked: 12, likely: 2 });
    running = null;
    expect(notify).toHaveBeenCalledWith({ finished: true, checked: 12, likely: 2 });
    await vi.waitFor(() => expect(work.end).toHaveBeenCalledWith(true));
    stop();
  });

  it('never asks with nothing to check, or from the background', () => {
    const { work, go, stop } = phone();
    expect(work.begin).not.toHaveBeenCalled();
    go('background');
    tap();
    expect(work.begin).not.toHaveBeenCalled();
    stop();
  });

  it('ends the card when the check pauses, and says nothing', async () => {
    const { work, notify, answer, go, stop } = phone();
    const run = tap();
    await answer(true);
    go('background');
    // Too hot, a Vision interruption or Stop: nothing moves until the climber is back.
    scanRun.end(run, { finished: false, checked: 4, likely: 0 });
    running = null;
    expect(work.end).toHaveBeenCalledWith(false);
    expect(notify).not.toHaveBeenCalled();
    stop();
  });

  it('says nothing in the app, nor when it could read no video', async () => {
    const { notify, answer, go, stop } = phone();
    const first = tap();
    await answer(true);
    scanRun.end(first, { finished: true, checked: 12, likely: 1 });
    expect(notify).not.toHaveBeenCalled();
    const second = tap();
    await answer(true);
    go('background');
    scanRun.end(second, { finished: true, checked: 0, likely: 0 });
    running = null;
    expect(notify).not.toHaveBeenCalled();
    stop();
  });

  it('after the system stopped it, waits for the climber to be back before asking again', async () => {
    const { work, answer, go, expire, stop } = phone();
    const run = tap();
    await answer(true);
    expire();
    scanRun.end(run, { finished: false, checked: 1, likely: 0 });
    expect(work.end).not.toHaveBeenCalled();
    tap();
    expect(work.begin).toHaveBeenCalledTimes(1);
    go('background');
    go('active');
    expect(work.begin).toHaveBeenCalledTimes(2);
    await answer(false);
    // Said no: held back while the app stays in front.
    scanRun.progress(running!, { checked: 1, total: 12 });
    expect(work.begin).toHaveBeenCalledTimes(2);
    go('background');
    go('active');
    expect(work.begin).toHaveBeenCalledTimes(3);
    stop();
  });

  it('lets the app go when it stops following', async () => {
    const { work, answer, stop } = phone();
    tap();
    await answer(true);
    stop();
    expect(work.end).toHaveBeenCalledWith(false);
  });
});
