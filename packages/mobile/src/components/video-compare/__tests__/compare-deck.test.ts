import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAround, buildTimeline, GHOST_AT_REST, type LinedUpMove } from '@boardsesh/video-compare';
import { CompareDeck, SEEK_PATIENCE_MS, type DeckView, type Opening } from '../compare-deck';

const move = (id: string, a: number, b: number): LinedUpMove => ({ id, at: { a, b }, ghost: GHOST_AT_REST });
const seconds = { a: 16, b: 23 };
const timeline = buildTimeline({ seconds, moves: [move('hold', 10, 10), move('top', 14, 20)] });

/** Writes down what it is told, in order. */
function fakePlayer(name: string, log: string[], frameRate: number | null = null) {
  let rate = 1;
  return {
    videoTrack: { frameRate },
    set currentTime(to: number) {
      log.push(`${name} to ${to.toFixed(2)}`);
    },
    get playbackRate() {
      return rate;
    },
    set playbackRate(next: number) {
      rate = next;
      log.push(`${name} at ${next}x`);
    },
    play: () => log.push(`${name} play`),
    pause: () => log.push(`${name} pause`),
  };
}

function openDeck(sides: 'both' | 'b' = 'both', opening?: Opening) {
  const log: string[] = [];
  const views: DeckView[] = [];
  const clock: { playhead: number; steady: boolean }[] = [];
  const b = fakePlayer('b', log);
  const deck = new CompareDeck(
    sides === 'both' ? { a: fakePlayer('a', log), b } : { b },
    { onView: (view) => views.push(view), onClock: (playhead, steady) => clock.push({ playhead, steady }) },
    opening,
  );
  const land = (a: number, bAt: number) => {
    deck.send({ type: 'time', side: 'a', at: a });
    deck.send({ type: 'time', side: 'b', at: bAt });
  };
  return { deck, log, views, clock, land };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('CompareDeck', () => {
  it('stops both players before it sends them to the start', () => {
    const { deck, log, views } = openDeck();
    deck.load(timeline);
    expect(log).toEqual(['a pause', 'b pause', 'a to 0.00', 'b to 0.00']);
    expect(views).toEqual([{ phase: 'paused', waiting: null, rate: 1, loop: null, dot: null, elapsed: 0 }]);
  });

  it('starts a player before it sets its speed, because iOS plays a paused one when the speed changes', () => {
    const { deck, log, land } = openDeck();
    deck.load(timeline);
    land(0, 0);
    deck.setRate(0.5);
    log.length = 0;
    deck.toggle();
    expect(log).toEqual(['a play', 'a at 0.5x', 'b play', 'b at 0.5x']);
  });

  it('goes on without a player that never says it arrived', () => {
    const { deck, log } = openDeck();
    deck.load(timeline);
    deck.toggle();
    log.length = 0;
    vi.advanceTimersByTime(SEEK_PATIENCE_MS);
    expect(log).toEqual(['a play', 'b play']);
  });

  it('gives a drag the full wait after its last seek', () => {
    const { deck, log } = openDeck();
    deck.load(timeline);
    deck.toggle();
    for (const to of [3, 4, 5]) {
      vi.advanceTimersByTime(SEEK_PATIENCE_MS - 100);
      deck.seek(to);
    }
    vi.advanceTimersByTime(SEEK_PATIENCE_MS - 100);
    expect(log.filter((line) => line.endsWith('play'))).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(log.filter((line) => line.endsWith('play'))).toHaveLength(2);
  });

  it('tells the screen about whole seconds, not every report', () => {
    const { deck, views, clock, land } = openDeck();
    deck.load(timeline);
    land(0, 0);
    deck.toggle();
    views.length = 0;
    clock.length = 0;
    [0.4, 0.8, 1.2].forEach((at) => land(at, at));
    expect(views.map(({ elapsed }) => elapsed)).toEqual([1]);
    expect(clock).toHaveLength(6);
    expect(clock.every(({ steady }) => steady)).toBe(true);
  });

  it('says who is waiting', () => {
    const { deck, views, land } = openDeck();
    deck.load(timeline);
    deck.seek(12);
    land(12, 12);
    deck.toggle();
    land(14, 14);
    expect(views.at(-1)?.waiting).toBe('a');
  });

  it.each([
    [24, null, 24],
    [30, null, 30],
    [60, null, 60],
    [24, 60, 60],
    [60, 30, 60],
    [24, 24, 24],
  ] as const)('steps forward and back at the fastest frame rate (%s and %s fps)', (first, second, fastest) => {
    const a = fakePlayer('a', [], first);
    const b = fakePlayer('b', [], second);
    const deck = new CompareDeck(second ? { a, b } : { a }, { onClock: vi.fn(), onView: vi.fn() });
    deck.load(buildTimeline({ seconds: { a: 10, b: second ? 10 : 0 }, moves: [] }), { at: 2, rate: 0.5 });
    deck.stepFrame(1);
    expect(deck.playhead).toBeCloseTo(2 + 1 / fastest, 8);
    deck.stepFrame(-1);
    expect(deck.playhead).toBeCloseTo(2, 8);
  });

  it('uses the current solo track even when its frame rate arrives late', () => {
    const b = fakePlayer('b', []);
    const deck = new CompareDeck({ b }, { onClock: vi.fn(), onView: vi.fn() });
    deck.load(buildTimeline({ seconds: { a: 0, b: 10 }, moves: [] }));
    deck.stepFrame(1);
    expect(deck.playhead).toBeCloseTo(1 / 30, 8);
    b.videoTrack.frameRate = 60;
    deck.stepFrame(1);
    expect(deck.playhead).toBeCloseTo(1 / 30 + 1 / 60, 8);
  });

  it('steps one frame and stops', () => {
    const { deck, log, land } = openDeck();
    deck.load(timeline);
    land(0, 0);
    deck.toggle();
    land(2, 2);
    log.length = 0;
    deck.nudge(0.5);
    expect(log).toEqual(['a pause', 'b pause', 'a to 2.50', 'b to 2.50']);
  });

  it('stays on the frame it shows, and at its speed, when the line-up changes', () => {
    const { deck, log, land } = openDeck();
    deck.load(timeline);
    deck.setRate(0.25);
    deck.seek(17);
    land(14, 17);
    log.length = 0;
    deck.load(buildTimeline({ seconds, moves: [move('hold', 10, 10), move('knee', 12, 18), move('top', 14, 20)] }));
    expect(log).toContain('b to 17.00');
    deck.toggle();
    vi.advanceTimersByTime(SEEK_PATIENCE_MS);
    expect(log).toContain('b at 0.25x');
  });

  it('says which lined-up move it is stopped on, and only while it is stopped', () => {
    const { deck, views, land } = openDeck();
    deck.load(timeline);
    deck.seek(20);
    land(14, 20);
    expect(views.at(-1)?.dot).toBe(1);
    deck.nudge(-0.5);
    expect(views.at(-1)?.dot).toBeNull();
    deck.seek(10);
    land(10, 10);
    expect(views.at(-1)?.dot).toBe(0);
    deck.toggle();
    expect(views.at(-1)?.dot).toBeNull();
  });

  it('lets go of both players on stand-by, and remembers where they stood', () => {
    const { deck, log, land } = openDeck();
    deck.load(timeline);
    deck.setRate(0.5);
    deck.seek(12);
    land(12, 12);
    deck.toggle();
    deck.standBy();
    expect(log.slice(-2)).toEqual(['a pause', 'b pause']);
    log.length = 0;
    // Moved by hand meanwhile. None of this is the deck's business.
    land(3, 19);
    deck.toggle();
    expect(log).toEqual([]);
    expect([deck.playhead, deck.rate]).toEqual([12, 0.5]);
  });

  it('goes on looping after stand-by on the same line-up, and not on another', () => {
    const { deck, views, land } = openDeck();
    deck.load(timeline);
    deck.seek(12);
    land(12, 12);
    deck.toggleLoop();
    deck.standBy();
    deck.load(timeline, { at: 12, rate: 1 });
    expect(views.at(-1)?.loop).toEqual([10, 20]);
    deck.standBy();
    deck.load(buildTimeline({ seconds, moves: [move('hold', 10, 10)] }), { at: 12, rate: 1 });
    expect(views.at(-1)?.loop).toBeNull();
  });

  it('is where it opens before its videos have loaded, and goes on looping there', () => {
    const opening: Opening = { at: 12, rate: 0.5, loop: [10, 20] };
    const { deck, views } = openDeck('both', opening);
    expect(deck.place).toEqual(opening);
    deck.load(timeline, opening);
    expect(views.at(-1)).toMatchObject({ rate: 0.5, loop: [10, 20] });
    expect(deck.place).toEqual(opening);
    deck.toggleLoop();
    expect(deck.place.loop).toBeNull();
  });

  it('plays on from where it is, and stays put at the end', () => {
    const { deck, log, views, land } = openDeck();
    deck.load(timeline);
    deck.seek(12);
    land(12, 12);
    deck.playOn();
    expect(views.at(-1)?.phase).toBe('running');
    deck.pause();
    deck.seek(timeline.total - 1 / 30);
    land(16, 23);
    log.length = 0;
    deck.playOn();
    expect(log).toEqual([]);
    // Pressing play there still starts over.
    deck.toggle();
    expect(log).toContain('a to 0.00');
  });

  it('does nothing after it is thrown away', () => {
    const { deck, log } = openDeck();
    deck.load(timeline);
    deck.toggle();
    deck.dispose();
    log.length = 0;
    vi.advanceTimersByTime(SEEK_PATIENCE_MS * 2);
    deck.toggle();
    deck.toggleLoop();
    expect(log).toEqual([]);
    expect(deck.playhead).toBe(0);
  });

  it('plays one video alone, from where the other climber was, without waiting for them', () => {
    const { deck, log, views } = openDeck('b');
    deck.load(buildTimeline({ seconds: { a: 0, b: 23 }, moves: [] }), { at: 17, rate: 0.5 });
    expect(log).toEqual(['b pause', 'b to 17.00']);
    deck.send({ type: 'time', side: 'b', at: 17 });
    deck.toggle();
    expect(log.slice(2)).toEqual(['b play', 'b at 0.5x']);
    expect(views.at(-1)).toMatchObject({ phase: 'running', waiting: null, elapsed: 17 });
    deck.send({ type: 'finished', side: 'b' });
    expect(views.at(-1)?.phase).toBe('ended');
  });
});

describe('a preview', () => {
  const match = buildAround(seconds, { a: 6, b: 9 }, 1);
  const preview = (opening?: Opening) => {
    const opened = openDeck('both', opening);
    opened.deck.load(timeline, { at: 12, rate: 1 });
    opened.deck.toggleLoop();
    opened.deck.standBy();
    opened.log.length = 0;
    opened.views.length = 0;
    opened.clock.length = 0;
    const onStopped = vi.fn();
    opened.deck.preview(match, 0.5, onStopped);
    return { ...opened, onStopped };
  };

  it('plays both around the match, over and over, and says nothing to the screen', () => {
    const { deck, log, views, clock, land, onStopped } = preview();
    expect(log).toEqual(expect.arrayContaining(['a to 5.00', 'b to 8.00']));
    land(5, 8);
    expect(log.slice(-4)).toEqual(['a play', 'a at 0.5x', 'b play', 'b at 0.5x']);
    expect([deck.listens, deck.expects('a'), deck.expects('b')]).toEqual([true, true, true]);
    log.length = 0;
    // Neither waits at the match.
    for (let into = 0.05; into < 2; into += 0.05) {
      land(5 + into, 8 + into);
    }
    expect(log).toEqual([]);
    land(7.02, 10.02);
    expect(log).toEqual(expect.arrayContaining(['a to 5.00', 'b to 8.00']));
    expect(onStopped).not.toHaveBeenCalled();
    expect([views, clock]).toEqual([[], []]);
  });

  it('leaves the place, the speed and the loop of the deck alone', () => {
    const { deck, land } = preview();
    const { place } = deck;
    expect(place).toMatchObject({ at: 12, rate: 1, loop: [10, 20] });
    land(5, 8);
    expect(deck.place).toEqual(place);
    deck.endPreview();
    expect(deck.place).toEqual(place);
    expect([deck.listens, deck.expects('a')]).toEqual([false, false]);
  });

  it('says so when something else stops it, and not when it is ended', () => {
    const { deck, log, land, onStopped } = preview();
    land(5, 8);
    deck.pause();
    expect(onStopped).toHaveBeenCalledOnce();
    onStopped.mockClear();
    log.length = 0;
    deck.endPreview();
    deck.preview(match, 0.5, onStopped);
    deck.endPreview();
    expect(onStopped).not.toHaveBeenCalled();
    log.length = 0;
    vi.advanceTimersByTime(SEEK_PATIENCE_MS * 2);
    expect(log).toEqual([]);
  });

  it('ends when the deck gets the videos back', () => {
    const { deck, land, views } = preview();
    land(5, 8);
    deck.load(timeline, { at: 12, rate: 1 });
    land(12, 12);
    expect(deck.playhead).toBeCloseTo(12);
    expect(views.at(-1)).toMatchObject({ phase: 'paused', rate: 1 });
  });
});
