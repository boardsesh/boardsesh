import { describe, expect, it } from 'vitest';
import { cardFraction, isStill, liveNotice, tallyTransfer } from '../background-card';
import { keepPostsRunning } from '../background-work';
import { flush, phone, run, sending, upOn } from './fake-card-phone';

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
    // It leaves the card, which others may still be on.
    expect(it_.heard).toEqual(['begin posting 1 of 1 5', 'end not done']);
    await it_.front(false);
    await it_.front(true);
    expect(it_.heard).toEqual(['begin posting 1 of 1 5', 'end not done', 'begin posting 1 of 1 6', 'end not done']);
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
      { total: null, sent: 0, channel: 'In progress', tapUrl: 'com.boardsesh.app://my-attempts' },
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
