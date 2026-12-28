import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkHandle } from '../../background-work/share-work';
import { keepScanRunning, scanFraction } from '../keep-scan-running';
import { scanRun, type ScanEnd } from '../scan-run';

function phone() {
  const app = { state: 'active' as 'active' | 'inactive' | 'background', listeners: new Set<() => void>() };
  const expired = new Set<() => void>();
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
    onExpired: (listener: () => void) => {
      expired.add(listener);
      return () => expired.delete(listener);
    },
  };
  const notify = vi.fn<(end: ScanEnd) => void>();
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
  });
  return {
    work,
    notify,
    stop,
    answer: async (isBegun: boolean) => {
      answer(isBegun);
      await Promise.resolve();
      await Promise.resolve();
    },
    go: (state: typeof app.state) => {
      app.state = state;
      app.listeners.forEach((listener) => listener());
    },
    expire: () => expired.forEach((listener) => listener()),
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

describe('the card while the iPhone checks how videos end', () => {
  it('counts the videos checked', () => {
    expect(scanFraction({ checked: 3, total: 12 })).toBe(0.25);
    expect(scanFraction({ checked: 0, total: 0 })).toBe(0);
    expect(scanFraction({ checked: 13, total: 12 })).toBe(1);
  });

  it('asks for the card when a tap starts a check, follows it and ends it as done', async () => {
    const { work, notify, answer, go, stop } = phone();
    const run = tap();
    expect(work.begin).toHaveBeenCalledWith({ title: 'Checking your videos', subtitle: '0 of 12 checked' });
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
    expect(work.end).toHaveBeenCalledWith(true);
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
