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
  const PAUSES = { canPause: true, confirmStop: true } as const;

  it('pauses what can go on from there, and the climber can go on with it', async () => {
    const app = await fakeApp();
    const pause = vi.fn();
    await app.ask();
    await app.post('a', PAUSES, { pause });
    expect(app.native.begin.mock.lastCall?.[0].action).toEqual({ kind: 'pause', label: 'pause posting' });
    app.tap('pause');
    expect(pause).toHaveBeenCalledOnce();
    // A tap ends nothing by itself. The engine says what became of its task.
    expect(app.native.end).not.toHaveBeenCalled();
    await app.post('a', { ...PAUSES, state: { is: 'paused', by: 'user' } });
    expect(app.native.end).toHaveBeenCalledOnce();
    await app.ask();
    await app.post('a', PAUSES, { pause });
    expect(app.begins()).toBe(2);
  });

  it('is one word for all of them when each does the same', async () => {
    const app = await fakeApp();
    const [pausePosts, pauseScan] = [vi.fn(), vi.fn()];
    await app.ask();
    await app.post('a', PAUSES, { pause: pausePosts });
    await app.scans('s', 1, { canPause: true }, { pause: pauseScan, stop: vi.fn() });
    expect(app.card()?.action).toEqual({ kind: 'pause', label: 'pauseAll' });
    app.tap('pause');
    expect([pausePosts.mock.calls.length, pauseScan.mock.calls.length]).toEqual([1, 1]);
    await app.post('a', {}, { stop: vi.fn() });
    await app.scans('s', 2, {}, { stop: vi.fn() });
    expect(app.card()?.action).toEqual({ kind: 'stop', label: 'stopAll' });
  });

  it('is not there when one of them would do something else, or has none', async () => {
    const app = await fakeApp();
    const [pause, stop] = [vi.fn(), vi.fn()];
    await app.ask();
    await app.post('a', PAUSES, { pause });
    await app.scans('s', 1, {}, { stop });
    expect(app.card()?.action).toBeNull();
    // A tap on the button from a moment before does only what it said.
    app.tap('pause');
    expect([pause.mock.calls.length, stop.mock.calls.length]).toEqual([1, 0]);
    await app.scans('s', 1, { confirmStop: true }, { stop });
    expect(app.card()?.action).toBeNull();
    await app.scans('s', 10, DONE);
    expect(app.card()?.action).toEqual({ kind: 'pause', label: 'pause posting' });
  });

  it('is not there when a stop would lose work, or the kind has no word for it', async () => {
    const app = await fakeApp({ scan: { button: () => null } });
    const stop = vi.fn();
    await app.ask();
    await app.post('a', { confirmStop: true }, { stop });
    expect(app.native.begin.mock.lastCall?.[0].action).toBeNull();
    app.tap('stop');
    expect(stop).not.toHaveBeenCalled();
    await app.post('a', DONE);
    await app.scans('s', 1, {}, { stop });
    expect(app.native.begin.mock.lastCall?.[0].action).toBeNull();
  });
});
