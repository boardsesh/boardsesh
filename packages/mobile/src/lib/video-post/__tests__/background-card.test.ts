import { describe, expect, it } from 'vitest';
import { cardFraction, isStill, liveNotice, tallyTransfer } from '../background-card';
import { run, sending, upOn } from './fake-card-phone';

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
