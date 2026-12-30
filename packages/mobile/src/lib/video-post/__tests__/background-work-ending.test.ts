import { describe, expect, it, vi } from 'vitest';
import { NOTICE_MS } from '../../background-work/settle-within';
import { keepPostsRunning } from '../background-work';
import { flush, phone, run, upOn } from './fake-card-phone';

describe('letting the app go after the message', () => {
  /** A phone whose message takes as long as the test says: the permission check, then the system taking it. */
  const slowToSay = () => {
    const it_ = phone();
    const said: (() => void)[] = [];
    it_.io.notify = (notice) => {
      it_.heard.push(`notify ${notice.kind}`);
      return new Promise<void>((resolve) => said.push(resolve));
    };
    return { it_, said };
  };

  it.each([
    { kind: 'live', last: null, up: [upOn('Floats Your Boat')] },
    { kind: 'failed', last: run({ onTheirWay: 0, failed: 1 }), up: [] },
  ])('keeps the app running until the system has the $kind message', async ({ kind, last, up }) => {
    const { it_, said } = slowToSay();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run());
    await it_.front(false);
    await it_.posts(last, up);
    expect(it_.heard.filter((each) => !each.startsWith('update'))).toEqual([
      'begin posting 1 of 1 0',
      `notify ${kind}`,
    ]);
    said.forEach((resolve) => resolve());
    await flush();
    expect(it_.heard.at(-1)).toMatch(/^end /);
  });

  it('lets the app go three seconds after the message when it never gets there, and not before', async () => {
    vi.useFakeTimers();
    // `flush` waits for a timer too.
    const step = async (doing: Promise<void>) => {
      await vi.advanceTimersByTimeAsync(0);
      await doing;
    };
    try {
      const { it_ } = slowToSay();
      keepPostsRunning(it_.io);
      await step(it_.tap());
      await step(it_.posts(run()));
      await step(it_.front(false));
      await step(it_.posts(null, [upOn('Floats Your Boat')]));
      expect(it_.heard.at(-1)).toBe('notify live');
      await vi.advanceTimersByTimeAsync(NOTICE_MS - 1);
      expect(it_.heard.at(-1)).toBe('notify live');
      await vi.advanceTimersByTimeAsync(1);
      expect(it_.heard.at(-1)).toBe('end done');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends at once when there is nothing to say, and once when it stops meanwhile', async () => {
    const quiet = phone();
    keepPostsRunning(quiet.io);
    await quiet.tap();
    await quiet.posts(run());
    await quiet.posts(null);
    expect(quiet.heard.at(-1)).toBe('end done');

    const { it_, said } = slowToSay();
    const stop = keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run());
    await it_.front(false);
    await it_.posts(null, [upOn('Floats Your Boat')]);
    const ends = () => it_.heard.filter((each) => each.startsWith('end'));
    expect(ends()).toEqual([]);
    stop();
    expect(ends()).toEqual(['end done']);
    said.forEach((resolve) => resolve());
    await flush();
    expect(ends()).toEqual(['end done']);
  });

  /** Runs one post up with the phone locked, up to the wait for the message. */
  const upWhileLocked = async (it_: ReturnType<typeof phone>, name = 'Floats Your Boat') => {
    await it_.posts(run());
    await it_.front(false);
    await it_.posts(null, [upOn(name)]);
  };
  const endsOf = (it_: ReturnType<typeof phone>) => it_.heard.filter((each) => each.startsWith('end'));

  it('ends nothing more when the system stops it during the wait', async () => {
    const { it_, said } = slowToSay();
    keepPostsRunning(it_.io);
    await it_.tap();
    await upWhileLocked(it_);
    it_.expire();
    said.forEach((resolve) => resolve());
    await flush();
    expect(endsOf(it_)).toEqual([]);
  });

  it('carries on with the same task when a post moves again during the wait', async () => {
    const { it_, said } = slowToSay();
    keepPostsRunning(it_.io);
    await it_.tap();
    await upWhileLocked(it_);
    await it_.posts(run({ number: 1, total: 1, percent: 10 }));
    said.forEach((resolve) => resolve());
    await flush();
    expect(endsOf(it_)).toEqual([]);
    expect(it_.heard.at(-1)).toBe('update 55 posting 1 of 1 10');
    await it_.posts(null);
    expect(endsOf(it_)).toEqual(['end done']);
  });

  it('does not let the wait of a stopped task end the next one before its message', async () => {
    vi.useFakeTimers();
    // `flush` waits for a timer, maybe several times in one step.
    const step = async (doing: Promise<void>) => {
      let isDone = false;
      void doing.then(() => (isDone = true));
      // A timer set while timers run is due a millisecond later.
      while (!isDone) {
        await vi.advanceTimersByTimeAsync(1);
      }
    };
    try {
      const { it_, said } = slowToSay();
      keepPostsRunning(it_.io);
      await step(it_.tap());
      // The first message never gets there, and the system stops the task while the app waits for it.
      await step(upWhileLocked(it_));
      it_.expire();
      await step(it_.front(true));
      await vi.advanceTimersByTimeAsync(2_000);
      await step(upWhileLocked(it_, 'Second'));
      expect(it_.heard.filter((each) => each.startsWith('begin'))).toHaveLength(2);
      // The first wait is over now, the second is not.
      await vi.advanceTimersByTimeAsync(2_500);
      expect(endsOf(it_)).toEqual([]);
      said[1]?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(endsOf(it_)).toEqual(['end done']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends the card when the native side has them all, and says that they are up later, once', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ preparing: 1 }));
    await it_.front(false);
    await it_.posts(run(), [], run({ onTheirWay: 0, total: 0 }));
    expect(it_.heard.at(-1)).toBe('end done');
    await it_.front(true);
    await it_.posts(run({ percent: 50 }), [], run({ onTheirWay: 0, total: 0 }));
    expect(it_.heard.at(-1)).toBe('end done');
    await it_.front(false);
    await it_.posts(null, [upOn('Floats Your Boat')]);
    expect(it_.heard.filter((each) => each.startsWith('notify'))).toHaveLength(1);
    expect(it_.heard.filter((each) => each.startsWith('begin'))).toHaveLength(1);
  });
});
