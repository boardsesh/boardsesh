// What the one card says for all the tasks on it, and what its button does.
import { CARD_HEARTBEAT_MS } from '@boardsesh/long-tasks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOW } from '../../__tests__/task-fixture';
import { taskUrl } from '../task-card';
import { fakeApp } from './fake-app';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const at = (fraction: number) => ({ progress: { type: 'fraction', fraction } }) as const;
const DONE = { state: { is: 'done' } } as const;

describe('the words', () => {
  it('names the task that started last, and counts the others', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a', { ...at(0.4), startedAt: NOW, home: { path: '/my-attempts' } });
    expect(app.card()).toMatchObject({
      title: 'Posting 3',
      subtitle: 'percent 40',
      tapUrl: 'com.boardsesh.app://my-attempts',
    });
    await app.scans('s', 3, { startedAt: NOW + 1, home: { path: '/you' } });
    expect(app.begins()).toBe(1);
    expect(app.card()).toMatchObject({
      title: 'andMore Checking 1',
      subtitle: 'count 3 10',
      tapUrl: 'com.boardsesh.app://you',
    });
    await app.scans('s', 10, DONE);
    expect(app.card()?.title).toBe('Posting 3');
    expect(app.native.end).not.toHaveBeenCalled();
  });

  it('says that it waits for signal, and never leaves the line empty', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a', { state: { is: 'waiting', reason: 'signal' } });
    expect(app.native.begin.mock.lastCall?.[0].subtitle).toBe('signal');
    await app.post('a', { progress: { type: 'unknown' } });
    expect(app.card()?.subtitle).toBe('channel');
    await app.post('a', { progress: { type: 'unknown' }, subtitle: { namespace: 'video', key: 'Copying' } });
    expect(app.card()?.subtitle).toBe('Copying');
  });

  it('leads to a screen with what it needs', () => {
    expect(taskUrl({ path: '/you', params: { tab: 'my videos' } })).toBe('com.boardsesh.app://you?tab=my%20videos');
  });
});

describe('how far it is', () => {
  it('never goes back when a task joins, leaves or stalls', async () => {
    const app = await fakeApp();
    const seen = () => app.native.update.mock.calls.map(([{ fraction }]) => fraction);
    await app.ask();
    await app.post('a', at(0.8));
    await app.scans('s', 0);
    await app.scans('s', 5);
    await app.post('a', at(0.9));
    // The post says nothing more. The scan goes on alone in the mean, with both still named.
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS / 2);
    await app.scans('s', 6);
    const joined = app.card()?.fraction ?? 0;
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS / 2);
    await app.scans('s', 9);
    expect(app.card()?.fraction).toBeGreaterThan(joined);
    expect(app.card()?.title).toContain('andMore');
    await app.scans('s', 10, DONE);
    await app.post('a', at(0.95));
    expect(seen()).toEqual([...seen()].sort((first, second) => first - second));
    expect(seen().at(-1)).toBeLessThan(1);
    // The next card starts over.
    await app.post('a', DONE);
    await app.post('b', at(0.1));
    expect(app.card()?.fraction).toBe(0.1);
  });

  it('keeps a stalled task on the card while it is the only one', async () => {
    const app = await fakeApp();
    await app.ask();
    await app.post('a', at(0.4));
    await vi.advanceTimersByTimeAsync(CARD_HEARTBEAT_MS * 5);
    expect(app.card()).toMatchObject({ title: 'Posting 3', fraction: 0.4 });
    expect(app.native.end).not.toHaveBeenCalled();
  });

  it('takes the finer number where a kind has one', async () => {
    let cut = 0.1;
    let tick = () => {};
    const app = await fakeApp({
      posts: {
        fraction: () => cut,
        changes: [
          (listener) => {
            tick = listener;
            return () => {};
          },
        ],
        transfer: () => ({ total: 100, sent: 0 }),
      },
    });
    await app.ask();
    await app.post('a', { progress: { type: 'unknown' } });
    cut = 0.3;
    tick();
    await app.settle();
    expect(app.card()).toMatchObject({ fraction: 0.3, transfer: { total: 100, sent: 0 } });
  });
});

describe('the button', () => {
  it('pauses what can go on, and stops only what loses nothing', async () => {
    const app = await fakeApp();
    const [pause, stopPosts, stopScan] = [vi.fn(), vi.fn(), vi.fn()];
    await app.ask();
    const canPause = { canPause: true, confirmStop: true, startedAt: NOW + 5 };
    await app.post('a', canPause, { pause, stop: stopPosts });
    expect(app.native.begin.mock.lastCall?.[0].action).toEqual({ kind: 'pause', label: 'pause' });
    await app.scans('s', 1, { startedAt: NOW }, { stop: stopScan });
    app.tap('pause');
    // One button for both: each does what it has, and no video is taken back.
    expect([pause.mock.calls.length, stopScan.mock.calls.length, stopPosts.mock.calls.length]).toEqual([1, 1, 0]);
    // A tap ends nothing by itself. The engines say what became of their tasks.
    expect(app.native.end).not.toHaveBeenCalled();
    await app.post('a', { ...canPause, state: { is: 'paused', by: 'user' } });
    expect(app.card()).toMatchObject({ title: 'Checking', action: { kind: 'stop', label: 'stop' } });
    await app.scans('s', 1, { state: { is: 'stopped' } });
    expect(app.native.end.mock.calls).toEqual([[false]]);
    // Resumed from its row: the climber asked, so the card comes back.
    await app.post('a', canPause);
    expect(app.begins()).toBe(2);
  });

  it('is not there when a stop would lose work and there is no pause', async () => {
    const app = await fakeApp();
    const stop = vi.fn();
    await app.ask();
    await app.post('a', { confirmStop: true }, { stop });
    expect(app.native.begin.mock.lastCall?.[0].action).toBeNull();
    app.tap('stop');
    expect(stop).not.toHaveBeenCalled();
  });
});
