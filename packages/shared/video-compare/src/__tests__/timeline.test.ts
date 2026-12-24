import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  cameraMoved,
  GHOST_AT_REST,
  ghostAt,
  loopAround,
  matchingTime,
  mirrorGhosts,
  placeMove,
  playheadFor,
  playheadForBoth,
  timesAt,
  usableMoves,
  type LinedUpMove,
} from '../index';

const move = (id: string, a: number, b: number, ghost = GHOST_AT_REST): LinedUpMove => ({ id, at: { a, b }, ghost });

describe('buildTimeline', () => {
  it('starts both videos together when nothing is lined up', () => {
    const timeline = buildTimeline({ seconds: { a: 12, b: 20 }, moves: [] });
    expect(timeline.total).toBe(20);
    expect(timeline.dots).toEqual([]);
    expect(timesAt(timeline, 15)).toEqual({ a: 12, b: 15 });
  });

  it('gives each stretch the time the slower climber needs', () => {
    const timeline = buildTimeline({ seconds: { a: 16, b: 23 }, moves: [move('hold', 10, 10), move('top', 14, 20)] });
    expect(timeline.dots).toEqual([10, 20]);
    expect(timeline.total).toBe(23);
    // The faster climber is at the top after 4 of the 10 seconds and stays there.
    expect(timesAt(timeline, 12)).toEqual({ a: 12, b: 12 });
    expect(timesAt(timeline, 17)).toEqual({ a: 14, b: 17 });
  });

  it('starts the shorter run-up late, so both reach the first move together', () => {
    const timeline = buildTimeline({ seconds: { a: 20, b: 20 }, moves: [move('start', 2, 6)] });
    expect(timeline.dots).toEqual([6]);
    expect(timesAt(timeline, 3)).toEqual({ a: 0, b: 3 });
    expect(timesAt(timeline, 5)).toEqual({ a: 1, b: 5 });
    expect(timesAt(timeline, 6)).toEqual({ a: 2, b: 6 });
  });

  it('has no run-up when the first move is the first frame of both', () => {
    const timeline = buildTimeline({ seconds: { a: 5, b: 5 }, moves: [move('start', 0, 0)] });
    expect(timeline.legs.map((leg) => leg.kind)).toEqual(['afterLast']);
    expect(timeline.dots).toEqual([0]);
  });

  it('copes with videos that have no length', () => {
    const timeline = buildTimeline({ seconds: { a: 0, b: 0 }, moves: [] });
    expect(timeline).toEqual({ total: 0, legs: [], dots: [] });
    expect(timesAt(timeline, 3)).toEqual({ a: 0, b: 0 });
    expect(loopAround(timeline, 0)).toBeNull();
    expect(matchingTime(timeline, 'a', 1)).toBe(0);
  });
});

describe('matchingTime', () => {
  const timeline = buildTimeline({ seconds: { a: 16, b: 23 }, moves: [move('hold', 8, 10), move('top', 12, 20)] });

  it('maps the same share of the way between two moves', () => {
    expect(matchingTime(timeline, 'a', 10)).toBeCloseTo(15);
    expect(matchingTime(timeline, 'b', 15)).toBeCloseTo(10);
  });

  it('lands on the lined-up move itself from either video', () => {
    expect(matchingTime(timeline, 'a', 8)).toBeCloseTo(10);
    expect(matchingTime(timeline, 'b', 20)).toBeCloseTo(12);
  });

  it('counts seconds from the nearest move outside them', () => {
    expect(matchingTime(timeline, 'a', 6)).toBeCloseTo(8);
    expect(matchingTime(timeline, 'b', 1)).toBeCloseTo(0);
    expect(matchingTime(timeline, 'a', 14)).toBeCloseTo(22);
    expect(matchingTime(timeline, 'b', 40)).toBeCloseTo(16);
  });
});

describe('loopAround', () => {
  const timeline = buildTimeline({ seconds: { a: 30, b: 30 }, moves: [move('hold', 10, 10), move('top', 14, 20)] });

  it('loops between the lined-up moves on either side', () => {
    expect(loopAround(timeline, 15)).toEqual([10, 20]);
    expect(loopAround(timeline, 10)).toEqual([10, 20]);
  });

  it('loops a few seconds where there is no move on both sides', () => {
    expect(loopAround(timeline, 4)).toEqual([2.5, 5.5]);
    expect(loopAround(timeline, 0)).toEqual([0, 3]);
    expect(loopAround(timeline, timeline.total)).toEqual([timeline.total - 3, timeline.total]);
  });
});

describe('placeMove', () => {
  const placed = [move('hold', 10, 10), move('top', 14, 20)];

  it('keeps moves in order', () => {
    const result = placeMove(placed, move('start', 1, 2));
    expect(result.ok && result.moves.map((each) => each.id)).toEqual(['start', 'hold', 'top']);
  });

  it('replaces the move being fixed', () => {
    const result = placeMove(placed, move('hold', 11, 9));
    expect(result.ok && result.moves).toEqual([move('hold', 11, 9), move('top', 14, 20)]);
  });

  it('names the move it would cross', () => {
    expect(placeMove(placed, move('new', 12, 8))).toEqual({ ok: false, clash: placed[0], reason: 'order' });
    expect(placeMove(placed, move('new', 15, 15))).toEqual({ ok: false, clash: placed[1], reason: 'order' });
  });

  it('refuses a move on top of another one in either video', () => {
    expect(placeMove(placed, move('new', 10.1, 14))).toEqual({ ok: false, clash: placed[0], reason: 'close' });
    expect(placeMove(placed, move('new', 12, 10))).toEqual({ ok: false, clash: placed[0], reason: 'close' });
  });
});

describe('usableMoves', () => {
  it('drops saved moves that no longer fit the videos', () => {
    const moves = [move('hold', 10, 10), move('back', 12, 8), move('late', 14, 20)];
    expect(usableMoves({ seconds: { a: 15, b: 15 }, moves }).map((each) => each.id)).toEqual(['hold']);
  });
});

describe('mirrorGhosts', () => {
  it('mirrors the placements, and twice puts them back', () => {
    const moves = [move('hold', 1, 1, { x: 0.2, y: 0.1, scale: 1.1, turn: 4 }), move('top', 5, 5)];
    expect(mirrorGhosts(moves).map(({ ghost }) => ghost)).toEqual([
      { x: -0.2, y: 0.1, scale: 1.1, turn: -4 },
      GHOST_AT_REST,
    ]);
    expect(mirrorGhosts(mirrorGhosts(moves))).toEqual(moves);
  });
});

describe('playheadFor', () => {
  it('finds a frame again after the moves around it changed', () => {
    const seconds = { a: 16, b: 23 };
    const before = buildTimeline({ seconds, moves: [move('top', 14, 20)] });
    const after = buildTimeline({ seconds, moves: [move('hold', 9, 12), move('top', 14, 20)] });
    for (const at of [0, 3, 11.5, 14, 15.9]) {
      expect(timesAt(before, playheadFor(before, 'a', at)).a).toBeCloseTo(at);
      expect(timesAt(after, playheadFor(after, 'a', at)).a).toBeCloseTo(at);
    }
    expect(playheadFor(buildTimeline({ seconds: { a: 0, b: 0 }, moves: [] }), 'a', 3)).toBe(0);
  });
});

describe('playheadForBoth', () => {
  const seconds = { a: 20, b: 30 };
  const timeline = buildTimeline({ seconds, moves: [move('hold', 5, 5), move('top', 7, 15)] });

  it('is the way back from any moment, also while one climber waits', () => {
    // Waiting before the first move, at the second, and after the end.
    const late = buildTimeline({ seconds, moves: [move('hold', 2, 5), move('top', 7, 15)] });
    for (const playhead of [0, 1, 4, 5, 6, 10, 15, 18, 29, 30]) {
      expect(playheadForBoth(timeline, timesAt(timeline, playhead))).toBeCloseTo(playhead);
      expect(playheadForBoth(late, timesAt(late, playhead))).toBeCloseTo(playhead);
    }
  });

  it('goes by whoever takes longer when the two do not match yet', () => {
    expect(playheadForBoth(timeline, { a: 6, b: 10 })).toBe(10);
    expect(playheadForBoth(timeline, { a: 6, b: 20 })).toBe(15);
    expect(playheadForBoth(buildTimeline({ seconds: { a: 0, b: 0 }, moves: [] }), { a: 1, b: 1 })).toBe(0);
  });
});

describe('the ghost', () => {
  const low = { x: 0, y: 0, scale: 1, turn: 0 };
  const high = { x: -0.2, y: 0.1, scale: 0.9, turn: 4 };
  const moves = [move('hold', 10, 10, low), move('top', 14, 20, high)];
  const { dots } = buildTimeline({ seconds: { a: 20, b: 30 }, moves });

  it('glides from one placement to the next and holds outside them', () => {
    expect(ghostAt(moves, dots, 3)).toEqual(low);
    expect(ghostAt(moves, dots, 15)).toEqual({ x: -0.1, y: 0.05, scale: 0.95, turn: 2 });
    expect(ghostAt(moves, dots, 25)).toEqual(high);
    expect(ghostAt([], [], 5)).toEqual(GHOST_AT_REST);
  });

  it('notices that a camera moved', () => {
    expect(cameraMoved(moves)).toBe(true);
    expect(cameraMoved([moves[0], move('near', 12, 12, { ...low, x: 0.05 })])).toBe(false);
    // Only tilted, as when the phone slips against a bag.
    expect(cameraMoved([moves[0], move('tilted', 12, 12, { ...low, turn: -4 })])).toBe(true);
    expect(cameraMoved([moves[0], move('level', 12, 12, { ...low, turn: 3 })])).toBe(false);
    expect(cameraMoved([])).toBe(false);
  });
});
