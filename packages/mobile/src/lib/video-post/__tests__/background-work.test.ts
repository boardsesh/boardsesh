import { describe, expect, it, vi } from 'vitest';
import { cardFraction, isStill, liveNotice, tallyTransfer, type Transfer, type Upload } from '../background-card';
import { keepPostsRunning, type KeepRunningIO } from '../background-work';
import type { PostView } from '../post-views';
import type { PostingNow } from '../posting-now';
import { CLIMB } from './fake-phone';

const run = (change: Partial<PostingNow> = {}): PostingNow => ({
  line: 'posting',
  number: 1,
  total: 1,
  onTheirWay: 1,
  failed: 0,
  preparing: 0,
  waiting: 0,
  percent: null,
  ...change,
});
const sending = (id: string, bytes: number, landed: number | null, kind = 'uploading') =>
  ({ id, bytes, landed, stage: { kind } }) as Upload;
const upOn = (name: string) => ({ id: name, climb: { ...CLIMB, name } }) as unknown as PostView;
/** Lets a promise that is already settled be heard. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type Options = { isAvailable?: boolean; isFront?: boolean; says?: boolean };

/** A phone with the system's card, the run of posts and the app, all by hand. */
function phone({ isAvailable = true, isFront = true, says = true }: Options = {}) {
  const heard: string[] = [];
  const heardBytes: (Transfer & { channel?: string })[] = [];
  const listeners = {
    posting: new Set<() => void>(),
    app: new Set<() => void>(),
    cut: new Set<() => void>(),
    waits: new Set<() => void>(),
  };
  const done = new Set<(up: readonly PostView[]) => void>();
  const expired = new Set<() => void>();
  const asked = new Set<() => void>();
  const state = {
    posting: null as PostingNow | null,
    isFront,
    isAway: !isFront,
    cut: 0,
    cutWaits: false,
    uploads: [] as Upload[],
    says,
  };
  const add = <Listener>(to: Set<Listener>, listener: Listener) => {
    to.add(listener);
    return () => void to.delete(listener);
  };
  const io: KeepRunningIO = {
    work: {
      isAvailable: () => isAvailable,
      begin: async ({ subtitle, channel, transfer }) => {
        heard.push(`begin ${subtitle}`);
        heardBytes.push({ ...transfer, channel });
        return state.says;
      },
      update: ({ fraction, subtitle, transfer }) => {
        heard.push(`update ${Math.floor(fraction * 100)} ${subtitle}`);
        heardBytes.push(transfer);
      },
      end: (succeeded) => heard.push(`end ${succeeded ? 'done' : 'not done'}`),
      onExpired: (listener) => add(expired, listener),
    },
    posting: {
      now: () => state.posting,
      subscribe: (listener) => add(listeners.posting, listener),
      onDone: (listener) => add(done, listener),
      uploads: () => state.uploads,
    },
    cut: {
      done: () => state.cut,
      subscribe: (listener) => add(listeners.cut, listener),
      waitsForApp: () => state.cutWaits,
      subscribeWaits: (listener) => add(listeners.waits, listener),
    },
    asked: (listener) => add(asked, listener),
    app: {
      isFront: () => state.isFront,
      isAway: () => state.isAway,
      subscribe: (listener) => add(listeners.app, listener),
    },
    words: ({ line, number, total, percent }) => ({
      title: 'Posting to Boardsesh',
      subtitle: `${line} ${number} of ${total} ${percent ?? 0}`,
    }),
    channel: () => 'Video posts',
    notify: (notice) => void heard.push(`notify ${JSON.stringify(notice)}`),
  };
  return {
    heard,
    heardBytes,
    io,
    /** What the upload queue holds. Heard with the next `posts`. */
    holds(uploads: Upload[]) {
      state.uploads = uploads;
    },
    /** A cut that died with the app away starts or stops waiting for the climber. */
    async cutWaits(isWaiting: boolean) {
      state.cutWaits = isWaiting;
      listeners.waits.forEach((listener) => listener());
      await flush();
    },
    async posts(posting: PostingNow | null, up: readonly PostView[] = []) {
      state.posting = posting;
      listeners.posting.forEach((listener) => listener());
      if (up.length > 0) {
        done.forEach((listener) => listener(up));
      }
      await flush();
    },
    /** In front, or in another app. */
    /** The climber taps Post, Try again or answers about mobile data. */
    async tap() {
      asked.forEach((listener) => listener());
      await flush();
    },
    async front(isNowFront: boolean) {
      state.isFront = isNowFront;
      state.isAway = !isNowFront;
      listeners.app.forEach((listener) => listener());
      await flush();
    },
    /** Under Control Center or the phone's own sheet: not in front, and not away either. */
    async underCover() {
      state.isFront = false;
      state.isAway = false;
      listeners.app.forEach((listener) => listener());
      await flush();
    },
    cutTo(fraction: number) {
      state.cut = fraction;
      listeners.cut.forEach((listener) => listener());
    },
    expire() {
      expired.forEach((listener) => listener());
    },
    refuse() {
      state.says = false;
    },
  };
}

describe('how far the card says it is', () => {
  it('counts being made ready and going up as one half each', () => {
    expect(cardFraction(run({ line: 'getting', preparing: 1 }), 0)).toBe(0);
    expect(cardFraction(run({ line: 'getting', preparing: 1 }), 0.5)).toBe(0.25);
    expect(cardFraction(run({ percent: 40 }), 0)).toBe(0.7);
    expect(cardFraction(run({ number: 2, total: 3, preparing: 2, percent: 33 }), 0.5)).toBeCloseTo(0.415, 3);
    expect(cardFraction(run({ total: 0, onTheirWay: 0 }), 1)).toBe(0);
    expect(cardFraction(run({ percent: 140 }), 0)).toBe(1);
  });

  it('stands still when nothing moves without the climber', () => {
    expect(isStill(null)).toBe(true);
    expect(isStill(run({ onTheirWay: 0, failed: 1 }))).toBe(true);
    expect(isStill(run({ line: 'wifi', waiting: 1 }))).toBe(true);
    expect(isStill(run({ line: 'asks', onTheirWay: 2, waiting: 1 }))).toBe(false);
    // A cut that waits for the climber holds every video still to be made ready, not one that goes up.
    expect(isStill(run({ line: 'getting', preparing: 1 }), true)).toBe(true);
    expect(isStill(run({ line: 'getting', preparing: 1 }), false)).toBe(false);
    expect(isStill(run({ onTheirWay: 2, preparing: 1 }), true)).toBe(false);
  });

  it('counts the bytes a job sends from where each video was, and never less sent', () => {
    const tally = tallyTransfer();
    expect(tally.look([sending('a', 1000, 200), sending('old', 500, 500, 'live')], false)).toEqual({
      total: 800,
      sent: 0,
    });
    expect(tally.look([sending('a', 1000, 600), sending('b', 300, 0)], true)).toEqual({ total: null, sent: 400 });
    // Up counts whole, failed counts what it sent.
    expect(tally.look([sending('a', 1000, null, 'processing'), sending('b', 300, 100, 'failed')], false)).toEqual({
      total: 900,
      sent: 900,
    });
    expect(tally.look([], false)).toEqual({ total: 900, sent: 900 });
    tally.reset();
    expect(tally.look([], false)).toEqual({ total: 0, sent: 0 });
  });

  it('names the climb of one video, and counts several', () => {
    expect(liveNotice([upOn('Floats Your Boat')])).toEqual({
      kind: 'live',
      climbName: 'Floats Your Boat',
      count: 1,
      ids: ['Floats Your Boat'],
    });
    expect(liveNotice([upOn('One'), upOn('Two')])).toEqual({
      kind: 'live',
      climbName: null,
      count: 2,
      ids: ['One', 'Two'],
    });
  });
});

describe('keeping the app running for the posts', () => {
  it('asks only with the app in front, and keeps the card up to date once per whole percent', async () => {
    const it_ = phone({ isFront: false });
    keepPostsRunning(it_.io);
    await it_.posts(run({ line: 'getting', preparing: 1 }));
    expect(it_.heard).toEqual([]);
    await it_.front(true);
    expect(it_.heard).toEqual(['begin getting 1 of 1 0']);
    it_.cutTo(0.004);
    it_.cutTo(0.5);
    it_.cutTo(0.502);
    await it_.posts(run({ percent: 10 }));
    await it_.posts(run({ percent: 10 }));
    expect(it_.heard.slice(1)).toEqual(['update 25 getting 1 of 1 0', 'update 55 posting 1 of 1 10']);
  });

  it('ends with success when nothing is left, and without when more failed or all wait for the climber', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ failed: 1, onTheirWay: 1 }));
    await it_.posts(run({ onTheirWay: 0, failed: 1 }));
    await it_.posts(run());
    await it_.posts(run({ onTheirWay: 0, failed: 1 }));
    await it_.posts(run({ line: 'posting', onTheirWay: 2, waiting: 1 }));
    await it_.posts(run({ line: 'wifi', waiting: 1 }));
    expect(it_.heard.filter((said) => !said.startsWith('update'))).toEqual([
      'begin posting 1 of 1 0',
      'end done',
      'begin posting 1 of 1 0',
      'end not done',
      'begin posting 1 of 1 0',
      'end not done',
    ]);
  });

  it('does not ask again after the climber or the system stopped it, until they are back in the app', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ percent: 5 }));
    it_.expire();
    await it_.posts(run({ percent: 30 }));
    expect(it_.heard).toEqual(['begin posting 1 of 1 5', 'update 52 posting 1 of 1 5']);
    await it_.front(false);
    await it_.posts(run({ percent: 40 }));
    await it_.front(true);
    expect(it_.heard.slice(2)).toEqual(['begin posting 1 of 1 40', 'update 70 posting 1 of 1 40']);
  });

  it('does not ask again after the system said no, until they are back in the app', async () => {
    const it_ = phone({ says: false });
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ percent: 5 }));
    await it_.posts(run({ percent: 6 }));
    expect(it_.heard).toEqual(['begin posting 1 of 1 5']);
    await it_.front(false);
    await it_.front(true);
    expect(it_.heard).toEqual(['begin posting 1 of 1 5', 'begin posting 1 of 1 6']);
  });

  it('does not ask at a cold start with posts that go on by themselves, only once the climber does something', async () => {
    const tapped = phone();
    keepPostsRunning(tapped.io);
    await tapped.posts(run({ percent: 20 }));
    await tapped.posts(run({ percent: 30 }));
    expect(tapped.heard).toEqual([]);
    await tapped.tap();
    expect(tapped.heard[0]).toBe('begin posting 1 of 1 30');

    const back = phone();
    keepPostsRunning(back.io);
    await back.posts(run({ percent: 20 }));
    await back.front(false);
    expect(back.heard).toEqual([]);
    await back.front(true);
    expect(back.heard[0]).toBe('begin posting 1 of 1 20');
  });

  // Control Center, a call or a sheet of the phone's own makes the app inactive for a moment. Closing it is no return.
  it('counts coming back from under the phone’s own sheet as nothing the climber did', async () => {
    const restored = phone();
    keepPostsRunning(restored.io);
    await restored.posts(run({ percent: 20 }));
    await restored.underCover();
    await restored.front(true);
    expect(restored.heard).toEqual([]);

    const stopped = phone();
    keepPostsRunning(stopped.io);
    await stopped.tap();
    await stopped.posts(run({ percent: 5 }));
    stopped.expire();
    await stopped.underCover();
    await stopped.front(true);
    await stopped.posts(run({ percent: 30 }));
    expect(stopped.heard.filter((said) => said.startsWith('begin'))).toEqual(['begin posting 1 of 1 5']);
  });

  it('counts coming back from another app as a return, also through the moment in between', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.posts(run({ percent: 20 }));
    // Leaving and coming back, the app is inactive on the way both times.
    await it_.underCover();
    await it_.front(false);
    await it_.underCover();
    expect(it_.heard).toEqual([]);
    await it_.front(true);
    expect(it_.heard[0]).toBe('begin posting 1 of 1 20');
  });

  it('lets the app go while a cut that died away waits, and asks again once the climber is back', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ line: 'getting', preparing: 1 }));
    await it_.front(false);
    await it_.cutWaits(true);
    // Not done: the post is still there, only nothing happens until they are back.
    expect(it_.heard).toEqual(['begin getting 1 of 1 0', 'end not done']);
    await it_.front(true);
    expect(it_.heard).toHaveLength(2);
    await it_.cutWaits(false);
    expect(it_.heard).toEqual(['begin getting 1 of 1 0', 'end not done', 'begin getting 1 of 1 0']);
  });

  it('keeps the job while a cut waits, if another video still goes up', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ line: 'getting', total: 2, onTheirWay: 2, preparing: 1 }));
    await it_.front(false);
    await it_.cutWaits(true);
    expect(it_.heard.filter((said) => !said.startsWith('update'))).toEqual(['begin getting 1 of 2 0']);
  });

  it('tells the system the bytes, unknown while a video is made ready, with the channel’s name', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ line: 'getting', preparing: 1 }));
    it_.holds([sending('a', 1000, 0)]);
    await it_.posts(run({ percent: 0 }));
    it_.holds([sending('a', 1000, 400)]);
    await it_.posts(run({ percent: 40 }));
    expect(it_.heardBytes).toEqual([
      { total: null, sent: 0, channel: 'Video posts' },
      { total: 1000, sent: 0 },
      { total: 1000, sent: 400 },
    ]);
  });

  it('lets the app go when it stops, also while the system still answers', async () => {
    const running = phone();
    keepPostsRunning(running.io)();
    expect(running.heard).toEqual([]);
    const stop = keepPostsRunning(running.io);
    await running.tap();
    await running.posts(run());
    stop();
    expect(running.heard.at(-1)).toBe('end not done');

    const asking = phone();
    const stopAsking = keepPostsRunning(asking.io);
    await asking.tap();
    void asking.posts(run());
    stopAsking();
    await flush();
    expect(asking.heard).toEqual(['begin posting 1 of 1 0', 'end not done']);
  });
});

const LIVE_NOTICE = 'notify {"kind":"live","climbName":"Floats Your Boat","count":1,"ids":["Floats Your Boat"]}';

describe('the message when the last one is done', () => {
  it('names the climb when the phone is locked, and says nothing in the app', async () => {
    const away = phone();
    keepPostsRunning(away.io);
    await away.tap();
    await away.posts(run());
    await away.front(false);
    await away.posts(null, [upOn('Floats Your Boat')]);
    expect(away.heard).toContain(LIVE_NOTICE);

    const here = phone();
    keepPostsRunning(here.io);
    await here.tap();
    await here.posts(run());
    await here.posts(null, [upOn('Floats Your Boat')]);
    expect(here.heard.filter((said) => said.startsWith('notify'))).toEqual([]);
  });

  it('says that one did not go up, once, even when others did', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ total: 2, onTheirWay: 2 }));
    await it_.front(false);
    await it_.posts(run({ total: 1, onTheirWay: 0, failed: 1 }), [upOn('Floats Your Boat')]);
    expect(it_.heard.filter((said) => said.startsWith('notify'))).toEqual(['notify {"kind":"failed"}']);
  });

  it('stays quiet about a failure from before the run', async () => {
    const it_ = phone();
    await it_.posts(run({ onTheirWay: 0, failed: 1 }));
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ failed: 1 }));
    await it_.front(false);
    await it_.posts(run({ onTheirWay: 0, failed: 1 }), [upOn('Floats Your Boat')]);
    expect(it_.heard.filter((said) => said.startsWith('notify'))).toEqual([LIVE_NOTICE]);
  });

  it('says nothing under Control Center or the phone’s own sheet, where the toast comes instead', async () => {
    const it_ = phone();
    keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ total: 2, onTheirWay: 2 }));
    await it_.underCover();
    await it_.posts(run({ onTheirWay: 0, failed: 1 }), [upOn('Floats Your Boat')]);
    await it_.posts(run(), []);
    await it_.posts(null, [upOn('Floats Your Boat')]);
    expect(it_.heard.filter((said) => said.startsWith('notify'))).toEqual([]);
  });
});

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

  it('lets the app go after a few seconds when the message never gets there', async () => {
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
      await vi.advanceTimersByTimeAsync(1_000);
      expect(it_.heard.at(-1)).toBe('notify live');
      await vi.advanceTimersByTimeAsync(5_000);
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
});

describe('a phone that cannot keep the app running: Android, a browser, iOS below 26', () => {
  it('never asks, never touches the card and never says anything', async () => {
    const it_ = phone({ isAvailable: false });
    const stop = keepPostsRunning(it_.io);
    await it_.tap();
    await it_.posts(run({ line: 'getting', preparing: 1 }));
    it_.cutTo(0.5);
    await it_.front(false);
    await it_.posts(run({ onTheirWay: 0, failed: 1 }));
    await it_.front(true);
    await it_.posts(run());
    await it_.front(false);
    await it_.posts(null, [upOn('Floats Your Boat')]);
    stop();
    expect(it_.heard).toEqual([]);
  });
});
