// The three rules every kind follows: asked in this session, held back after a stop, and notify, then end.
import { CARD_HEARTBEAT_MS, CARD_HUNG_MS } from '@boardsesh/long-tasks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_MS } from '../../../background-work/settle-within';
import type { ExpiredReason } from '../../../background-work/share-work';
import { NOW } from '../../__tests__/task-fixture';
import { fakeApp } from './fake-app';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const DONE = { state: { is: 'done' }, canStop: false } as const;

describe('asked in this session', () => {
  it('never asks for work that goes on by itself after a relaunch, until the climber does something', async () => {
    const app = await fakeApp();
    await app.post('a');
    expect(app.begins()).toBe(0);
    await app.go('inactive');
    await app.go('active');
    expect(app.begins()).toBe(0);
    await app.ask();
    expect(app.begins()).toBe(1);
  });

  it('counts coming back from another app, and never asks from there', async () => {
    const app = await fakeApp();
    await app.go('background');
    await app.post('a');
    await app.ask();
    await app.go('inactive');
    expect(app.begins()).toBe(0);
    await app.go('active');
    expect(app.begins()).toBe(1);
  });

  it('asks at once for a kind that only a tap starts', async () => {
    const app = await fakeApp();
    await app.scans('s', 0);
    expect(app.native.begin).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Checking', subtitle: 'count 0 10', channel: 'channel' }),
    );
  });

  it('does not hold what one climber asked for against the next', async () => {
    const app = await fakeApp();
    await app.ask();
    app.tasks.setOwner('sam');
    await app.post('s', { owner: 'sam' });
    expect(app.begins()).toBe(0);
  });

  it('never asks for automatic work, nor counts it', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('sync', { origin: 'automatic' });
    expect(app.begins()).toBe(0);
    await app.post('a', { origin: 'user' });
    expect(app.native.begin).toHaveBeenCalledWith(expect.objectContaining({ title: 'Posting 3' }));
  });
});

describe('held back', () => {
  it.each<ExpiredReason>(['system', 'heat', 'network', 'user'])(
    'after a stop for %s waits until the climber is back, and says why meanwhile',
    async (reason) => {
      const app = await fakeApp();
      await app.ask();
      await app.post('a');
      await app.go('background');
      app.expiring(reason);
      app.expired(reason);
      expect(app.halts.of('video-post')).toBe(reason);
      expect(app.halts.of('ending-scan')).toBeNull();
      await app.post('a', { progress: { type: 'fraction', fraction: 0.5 } });
      await app.ask();
      await app.go('inactive');
      expect([app.begins(), app.halts.of('video-post')]).toEqual([1, reason]);
      await app.go('active');
      expect([app.begins(), app.halts.of('video-post')]).toEqual([2, null]);
    },
  );

  it('goes on without the card when it stops in front, and the next Post gets one', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a');
    app.expiring('network');
    app.expired('network');
    // The app runs, so nothing halts it: no row may say that it waits for signal once that is back.
    expect(app.halts.of('video-post')).toBeNull();
    await app.post('a', { progress: { type: 'fraction', fraction: 0.5 } });
    expect(app.begins()).toBe(1);
    await app.ask();
    expect([app.begins(), app.halts.of('video-post')]).toEqual([2, null]);
    expect(app.native.begin.mock.lastCall?.[0].subtitle).toBe('percent 50');
    await app.go('background');
    expect(app.halts.of('video-post')).toBeNull();
  });

  it('hears a tap in the half second before the end, and lets the system end the card', async () => {
    const app = await fakeApp();
    const pause = vi.fn();
    const canPause = { canPause: true, confirmStop: true };
    await app.ask();
    await app.post('a', canPause, { pause });
    await app.go('background');
    app.expiring('system');
    app.tap('pause');
    expect(pause).toHaveBeenCalledOnce();
    await app.post('a', { ...canPause, state: { is: 'paused', by: 'user' } });
    expect(app.native.end).not.toHaveBeenCalled();
    app.expired('system');
    await app.settle();
    expect([app.begins(), vi.getTimerCount()]).toEqual([1, 0]);
  });

  it('waits after a no too, and holds no place on the card for it', async () => {
    const app = await fakeApp();
    app.phone.says = false;
    await app.scans('s', 0);
    await app.scans('s', 1);
    expect(app.begins()).toBe(1);
    app.phone.says = true;
    await app.go('background');
    await app.go('active');
    expect(app.begins()).toBe(2);
  });

  it('stays held back when the work stops by itself in the half second before the end', async () => {
    const app = await fakeApp();
    await app.scans('s', 1);
    app.expiring('system');
    await app.scans('s', 1, { state: { is: 'paused', by: 'system' } });
    expect(app.native.end).not.toHaveBeenCalled();
    app.expired('system');
    await app.scans('s', 1);
    expect(app.begins()).toBe(1);
  });
});

describe('notify, then end', () => {
  it('ends once the phone has the message, and only while the climber is away', async () => {
    const app = await fakeApp();
    let deliver = () => {};
    const message = vi.fn(() => new Promise<void>((resolve) => (deliver = resolve)));
    await app.ask();
    await app.post('a');
    await app.go('background');
    app.notify(message);
    await app.post('a', DONE);
    expect(message).toHaveBeenCalledOnce();
    expect(app.native.end).not.toHaveBeenCalled();
    deliver();
    await app.settle();
    expect(app.native.end.mock.calls).toEqual([[true]]);

    await app.go('active');
    await app.post('b');
    app.notify(message);
    await app.post('b', { state: { is: 'failed', reason: { namespace: 'video', key: 'x' }, isRetryable: true } });
    expect(message).toHaveBeenCalledOnce();
    expect(app.native.end).toHaveBeenLastCalledWith(false);
  });

  it('waits three seconds at most, and carries on when more comes in meanwhile', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a');
    await app.go('background');
    app.notify(() => new Promise<void>(() => {}));
    await app.post('a', DONE);
    await vi.advanceTimersByTimeAsync(NOTICE_MS - 1);
    expect(app.native.end).not.toHaveBeenCalled();
    await app.post('b');
    await vi.advanceTimersByTimeAsync(1);
    expect(app.native.end).not.toHaveBeenCalled();
    expect(app.begins()).toBe(1);
    await app.post('b', DONE);
    expect(app.native.end.mock.calls).toEqual([[true]]);
  });
});

describe('two kinds on the card', () => {
  it('keeps the card and its sign of life for the one that is left, with the message about the other', async () => {
    const app = await fakeApp();
    const message = vi.fn();
    await app.ask();
    await app.post('a');
    await app.scans('s', 1);
    await app.go('background');
    app.notify(message);
    await app.post('a', DONE);
    expect(message).toHaveBeenCalledOnce();
    expect(app.native.end).not.toHaveBeenCalled();
    expect(app.card()).toMatchObject({ title: 'Checking', subtitle: 'count 1 10' });
    expect(vi.getTimerCount()).toBe(1);
    app.native.update.mockClear();
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS);
    expect(app.native.update).toHaveBeenCalledOnce();
    // The posts are off the card: a stop is none of theirs.
    app.expired('system');
    expect([app.halts.of('video-post'), app.halts.of('ending-scan')]).toEqual([null, 'system']);
  });
});

describe('the sign of life', () => {
  it('goes on for work that comes further, stops for work that hangs, and comes back with it', async () => {
    const app = await fakeApp();
    const at = (fraction: number) => app.post('a', { progress: { type: 'fraction', fraction } });
    const beatsIn = async (minutes: number) => {
      app.native.update.mockClear();
      await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS * minutes);
      return app.native.update.mock.calls.length;
    };
    await app.ask();
    await at(0.4);
    for (const step of [1, 2, 3, 4, 5]) {
      // Too little to show, and still a tick.
      await at(0.4 + step / 10_000);
      expect(await beatsIn(1)).toBe(1);
    }
    await at(0.401);
    const beats = CARD_HUNG_MS / CARD_HEARTBEAT_MS - 1;
    expect(await beatsIn(30)).toBe(beats);
    await at(0.402);
    expect(await beatsIn(1)).toBe(1);
  });

  it('comes every minute with nothing new, and stops when the work pauses', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a', { progress: { type: 'fraction', fraction: 0.4 } });
    app.native.update.mockClear();
    await app.post('a', { progress: { type: 'fraction', fraction: 0.401 } });
    expect(app.native.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS * 2);
    expect(app.native.update).toHaveBeenCalledTimes(2);
    expect(app.card()).toMatchObject({ title: 'Posting 3', subtitle: 'percent 40', fraction: 0.4 });
    await app.post('a', { state: { is: 'paused', by: 'heat' } });
    app.native.update.mockClear();
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS * 3);
    expect(app.native.update).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops with the card and with the policy', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a');
    app.expired('system');
    expect(vi.getTimerCount()).toBe(0);
    await app.go('background');
    await app.go('active');
    expect(vi.getTimerCount()).toBe(1);
    app.stop();
    expect([vi.getTimerCount(), app.listening()]).toEqual([0, 0]);
    expect(app.native.end).toHaveBeenLastCalledWith(false);
  });
});
