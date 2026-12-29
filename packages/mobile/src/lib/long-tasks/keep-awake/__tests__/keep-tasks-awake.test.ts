import { describe, expect, it, vi } from 'vitest';
import { keepTasksAwake } from '../keep-tasks-awake';

const signal = () => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tell: () => listeners.forEach((listener) => listener()),
    size: () => listeners.size,
  };
};

function phone() {
  const held = new Set<string>(['wall']);
  const work = (tag: string) => {
    const changed = signal();
    const state = { isNeeded: false };
    return {
      source: { tag, isNeeded: () => state.isNeeded, subscribe: changed.subscribe },
      listeners: changed.size,
      set: (isNeeded: boolean) => {
        state.isNeeded = isNeeded;
        changed.tell();
      },
    };
  };
  const scan = work('ending-scan');
  const download = work('offline-download');
  const app = { isAway: false, changed: signal() };
  const hold = vi.fn((tag: string) => void held.add(tag));
  const start = () =>
    keepTasksAwake({
      sources: [scan.source, download.source],
      app: { isAway: () => app.isAway, subscribe: app.changed.subscribe },
      hold,
      release: (tag) => void held.delete(tag),
    });
  const go = (isAway: boolean) => {
    app.isAway = isAway;
    app.changed.tell();
  };
  return { held, hold, scan, download, start, go, appListeners: app.changed.size };
}

describe('the screen while tasks run', () => {
  it('is held for work that needs it, once, and let go when that ends', () => {
    const { held, hold, scan, start } = phone();
    start();
    expect([...held]).toEqual(['wall']);
    scan.set(true);
    scan.set(true);
    expect([...held]).toEqual(['wall', 'ending-scan']);
    expect(hold).toHaveBeenCalledOnce();
    scan.set(false);
    expect([...held]).toEqual(['wall']);
  });

  it('is held for work that was at it before', () => {
    const { held, scan, start } = phone();
    scan.set(true);
    start();
    expect(held.has('ending-scan')).toBe(true);
  });

  it('is let go in the background, and held again on return while the work goes on', () => {
    const { held, scan, download, start, go } = phone();
    start();
    scan.set(true);
    download.set(true);
    go(true);
    expect([...held]).toEqual(['wall']);
    // It ends while they are away, and other work begins.
    download.set(false);
    scan.set(true);
    expect([...held]).toEqual(['wall']);
    go(false);
    expect([...held]).toEqual(['wall', 'ending-scan']);
  });

  it('lets one kind go without the other', () => {
    const { held, scan, download, start } = phone();
    start();
    scan.set(true);
    download.set(true);
    scan.set(false);
    expect([...held]).toEqual(['wall', 'offline-download']);
  });

  it('leaves nothing behind when it stops', () => {
    const { held, scan, download, start, appListeners } = phone();
    const stop = start();
    scan.set(true);
    download.set(true);
    stop();
    expect([...held]).toEqual(['wall']);
    expect(scan.listeners() + download.listeners() + appListeners()).toBe(0);
    scan.set(true);
    expect([...held]).toEqual(['wall']);
  });

  it('lets go of what a reload left held', () => {
    const { held, start } = phone();
    held.add('ending-scan');
    start();
    expect([...held]).toEqual(['wall']);
  });
});
