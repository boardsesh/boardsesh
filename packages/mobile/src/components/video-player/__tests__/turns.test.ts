import { describe, expect, it } from 'vitest';
import { hear, secondPlayer, settle, startAt, turnTo, type Turn, type VideoNews } from '../turns';

/** With a next video that can load, unless a test says otherwise. */
const after = (turn: Turn, ...news: [number, VideoNews][]) =>
  news.reduce((last, [index, what]) => settle(hear(last, index, what), true), turn);
const second = secondPlayer;

describe('who has the second player', () => {
  it('is nobody at first, and the next video once the one in front has room', () => {
    const first = startAt(3);
    expect(second(first)).toBeNull();
    expect(second(after(first, [3, 'room']))).toBe(4);
  });

  it('is the page they came from until then, or for as long as no next video can load', () => {
    const turned = turnTo(startAt(3), 4);
    expect(second(turned)).toBe(3);
    expect(second(after(turned, [4, 'room']))).toBe(5);
    const last = settle(hear(turned, 4, 'room'), false);
    expect(second(last)).toBe(3);
    // The list went on.
    expect(second(settle(last, true))).toBe(5);
    expect(second(settle({ ...last, isStalled: true }, true))).toBe(3);
  });

  it('is nobody when the next video can not be watched any more, and not the page that let go of its player', () => {
    const loading = after(turnTo(startAt(3), 4), [4, 'room']);
    expect(second(settle(loading, false))).toBeNull();
    expect(second(settle(after(loading, [5, 'loaded']), false))).toBeNull();
    expect(second(settle(turnTo(after(startAt(3), [3, 'loaded']), 2), false))).toBeNull();
  });

  it('is the page they came from when they go back, which is the next one then', () => {
    const back = turnTo(after(startAt(3), [3, 'loaded']), 2);
    expect([second(back), back.ahead]).toEqual([3, 'loaded']);
    expect(second(after(back, [2, 'room'], [2, 'stalls']))).toBe(3);
    // It never got to play, so it may still be in the way.
    const early = turnTo(startAt(3), 2);
    expect([second(early), early.ahead, early.before]).toEqual([3, 'not-yet', 3]);
    expect(second(after(early, [2, 'room']))).toBe(3);
    expect(second(after(early, [2, 'room'], [2, 'stalls']))).toBeNull();
  });

  it('is still the page they went back from when it gets ready only then, and nobody when it fails', () => {
    const early = turnTo(startAt(3), 2);
    const ready = after(early, [3, 'loaded']);
    expect([second(ready), ready.ahead, ready.before]).toEqual([3, 'loaded', null]);
    expect(second(after(ready, [2, 'room'], [2, 'stalls']))).toBe(3);
    expect(second(after(early, [3, 'failed'], [2, 'room']))).toBeNull();
  });

  it('is nobody when the next one did not load, or was in the way before it had', () => {
    const loading = after(startAt(3), [3, 'room']);
    expect(second(after(loading, [4, 'failed']))).toBeNull();
    // Not the page they came from either: loading that again would take the network too.
    expect(second(after(turnTo(startAt(3), 4), [4, 'room'], [5, 'failed']))).toBeNull();
    expect(second(after(loading, [3, 'stalls']))).toBeNull();
    // Not again and again on a slow connection.
    expect(second(after(loading, [3, 'stalls'], [3, 'flows'], [3, 'room']))).toBeNull();
    expect(second(after(loading, [4, 'loaded'], [4, 'failed']))).toBeNull();
  });

  it('starts over with every turn', () => {
    const givenUp = after(startAt(3), [3, 'room'], [4, 'failed']);
    const turned = turnTo(givenUp, 4);
    expect(turned).toEqual({
      active: 4,
      isReady: false,
      before: 3,
      ahead: 'not-yet',
      isStalled: false,
      hasFailed: false,
    });
    expect(second(after(turned, [4, 'room']))).toBe(5);
  });

  it('is not the page they came from when that would not play, so it starts over when they come back', () => {
    // Its player goes as well, and says so.
    const failed = after(startAt(3), [3, 'failed'], [3, 'lost']);
    expect([second(turnTo(failed, 4)), second(turnTo(failed, 2))]).toEqual([null, null]);
    const broke = after(startAt(3), [3, 'loaded'], [3, 'failed'], [3, 'lost']);
    expect([second(turnTo(broke, 4)), second(turnTo(broke, 2))]).toEqual([null, null]);
    // They tried again, and it plays.
    expect(second(turnTo(after(failed, [3, 'loaded']), 4))).toBe(3);
    expect(hear(failed, 3, 'failed')).toBe(failed);
  });

  it('is nobody after the one in front lost its player, until that one has room again', () => {
    const loaded = after(startAt(3), [3, 'room'], [4, 'loaded']);
    const lost = after(loaded, [3, 'lost']);
    expect(second(lost)).toBeNull();
    expect(second(after(lost, [3, 'room']))).toBe(4);
    expect(second(after(turnTo(startAt(3), 4), [4, 'lost']))).toBeNull();
    // Going back from it, it is not one that has loaded.
    expect(turnTo(after(startAt(3), [3, 'loaded'], [3, 'lost']), 2).ahead).toBe('not-yet');
  });
});

describe('news', () => {
  it('that the one in front waits holds a video back that has loaded, and does not take it away', () => {
    const loaded = after(startAt(3), [3, 'room'], [4, 'loaded'], [3, 'stalls']);
    expect([second(loaded), loaded.isStalled]).toEqual([4, true]);
    expect(after(loaded, [3, 'flows']).isStalled).toBe(false);
    expect(turnTo(loaded, 4).isStalled).toBe(false);
  });

  it.each<[string, number, VideoNews]>([
    ['the next page, before it was given a player', 4, 'loaded'],
    ['the next page, before it was given a player', 4, 'failed'],
    ['the page before', 2, 'lost'],
    ['a page further on', 5, 'room'],
    ['the one in front, that nothing depends on', 3, 'plays'],
    ['the one in front, that nothing depends on', 3, 'flows'],
    ['the one in front, that nothing depends on', 3, 'lost'],
  ])('of %s changes nothing, so nothing is drawn', (_what, index, news) => {
    const turn = startAt(3);
    expect(hear(turn, index, news)).toBe(turn);
  });

  it('of the same turn, or told twice, changes nothing', () => {
    const loading = after(startAt(3), [3, 'room']);
    expect(turnTo(loading, 3)).toBe(loading);
    expect(hear(loading, 3, 'room')).toBe(loading);
    const stalled = after(loading, [4, 'loaded'], [3, 'stalls']);
    expect(hear(stalled, 3, 'stalls')).toBe(stalled);
    expect([settle(stalled, true), settle(startAt(3), true)]).toEqual([stalled, startAt(3)]);
  });
});
