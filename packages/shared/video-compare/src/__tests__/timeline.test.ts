import { describe, expect, it } from 'vitest';
import {
  buildAround,
  buildTimeline,
  cameraMoved,
  GHOST_AT_REST,
  ghostAt,
  guessAt,
  loopAround,
  matchingTime,
  mirrorGhosts,
  moveOn,
  playheadFor,
  playheadForBoth,
  settleMove,
  timesAt,
  usableMoves,
  type LinedUpMove,
} from '../index';

const move = (id: string, a: number, b: number, ghost = GHOST_AT_REST): LinedUpMove => ({ id, at: { a, b }, ghost });

describe('buildAround', () => {
  it('plays both through a match without a stop, as far as both videos go', () => {
    const middle = buildAround({ a: 20, b: 30 }, { a: 6, b: 9 }, 1);
    expect(middle).toMatchObject({ total: 2, dots: [1], legs: [{ from: { a: 5, b: 8 }, to: { a: 7, b: 10 } }] });
    const early = buildAround({ a: 20, b: 30 }, { a: 0.5, b: 9 }, 1);
    expect(early.legs).toMatchObject([{ from: { a: 0, b: 8.5 }, to: { a: 1.5, b: 10 } }]);
    const late = buildAround({ a: 20, b: 30 }, { a: 6, b: 29.75 }, 1);
    expect(late.legs).toMatchObject([{ from: { a: 5, b: 28.75 }, to: { a: 6.25, b: 30 } }]);
  });
});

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

describe('settleMove', () => {
  const placed = [move('hold', 10, 10), move('top', 14, 20)];
  const ids = (moves: readonly LinedUpMove[]) => moves.map(({ id }) => id);

  it('keeps moves in order', () => {
    const { moves, replaced } = settleMove(placed, move('start', 1, 2));
    expect(ids(moves)).toEqual(['start', 'hold', 'top']);
    expect(replaced).toEqual([]);
  });

  it('changes the move with the same id', () => {
    const { moves, replaced } = settleMove(placed, move('hold', 11, 9));
    expect(moves).toEqual([move('hold', 11, 9), move('top', 14, 20)]);
    expect(replaced).toEqual([]);
  });

  it('takes the place of a move that is later in one video and earlier in the other', () => {
    expect(settleMove(placed, move('new', 12, 8))).toEqual({
      moves: [move('new', 12, 8), placed[1]],
      replaced: [placed[0]],
    });
    expect(ids(settleMove(placed, move('new', 15, 15)).replaced)).toEqual(['top']);
  });

  it('takes the place of a move right beside it in either video', () => {
    expect(ids(settleMove(placed, move('new', 10.1, 14)).replaced)).toEqual(['hold']);
    expect(ids(settleMove(placed, move('new', 12, 10)).replaced)).toEqual(['hold']);
  });

  it('takes the place of every move it clashes with', () => {
    const { moves, replaced } = settleMove([...placed, move('end', 15, 25)], move('new', 16, 5));
    expect(ids(moves)).toEqual(['new']);
    expect(ids(replaced)).toEqual(['hold', 'top', 'end']);
  });

  it('puts the right match in the place of an older one that was wrong', () => {
    // Lined up on 0:14 against 0:15.5, when both climbers were there at 0:12.6 and 0:17.1.
    const before = [move('one', 3, 5), move('two', 8, 12), move('wrong', 14, 15.5), move('four', 20, 26)];
    const { moves, replaced } = settleMove(before, move('right', 12.6, 17.1));
    expect(ids(moves)).toEqual(['one', 'two', 'right', 'four']);
    expect(ids(replaced)).toEqual(['wrong']);
  });
});

describe('moveOn', () => {
  it('finds a move only when both videos are on it', () => {
    const moves = [move('hold', 10, 10), move('top', 14, 20)];
    expect(moveOn(moves, { a: 14.1, b: 19.9 })?.id).toBe('top');
    expect(moveOn(moves, { a: 14.1, b: 18 })).toBeUndefined();
  });
});

describe('guessAt', () => {
  const timeline = buildTimeline({ seconds: { a: 20, b: 30 }, moves: [move('hold', 5, 8), move('top', 7, 18)] });
  // On this clock the hold is at 8 and the top at 18.

  it('puts nobody at a move early, unlike the clock that plays', () => {
    expect(timesAt(timeline, 13)).toEqual({ a: 7, b: 13 });
    expect(guessAt(timeline, 13)).toEqual({ a: 6, b: 13 });
  });

  it('is on a lined-up move exactly when the clock is', () => {
    expect(guessAt(timeline, 8)).toEqual({ a: 5, b: 8 });
    expect(guessAt(timeline, 18)).toEqual({ a: 7, b: 18 });
  });

  it('counts the same seconds before the first move and after the last', () => {
    expect(guessAt(timeline, 6)).toEqual({ a: 3, b: 6 });
    expect(guessAt(timeline, 1)).toEqual({ a: 0, b: 1 });
    expect(guessAt(timeline, 21)).toEqual({ a: 10, b: 21 });
  });

  it('finds the way back to the clock', () => {
    for (const playhead of [0, 6, 8, 13, 17.5, 18, 25]) {
      expect(playheadForBoth(timeline, guessAt(timeline, playhead))).toBeCloseTo(playhead);
    }
  });

  it('copes with videos that have no length', () => {
    expect(guessAt(buildTimeline({ seconds: { a: 0, b: 0 }, moves: [] }), 3)).toEqual({ a: 0, b: 0 });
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
