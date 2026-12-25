// @vitest-environment jsdom
import { HIGH, LOW, MOVES, spots, start } from './line-up-harness';
import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LinedUpMove } from '@boardsesh/video-compare';
import { FRAME_SECONDS } from '../frames';
import { newest } from './fake-video';

describe('lining up one move after the other', () => {
  it('stays open, so five moves take one visit', () => {
    const { result, open, stopOn, save, lineUp, lined } = start([]);
    open();
    [2, 5, 8, 11, 14].forEach((at, index) => {
      act(() => lineUp().seekBoth(at));
      expect(lineUp()).toMatchObject({ number: null, changed: false });
      stopOn(at, at + 1);
      save();
      expect(lineUp()).toMatchObject({
        number: index + 1,
        changed: false,
        done: { did: 'linedUp', number: index + 1 },
      });
    });
    expect(result.current.moves.map(({ at }) => at)).toEqual([2, 5, 8, 11, 14].map((a) => ({ a, b: a + 1 })));
    expect(new Set(result.current.moves.map(({ id }) => id)).size).toBe(5);
    expect(lined.mock.calls).toEqual([[1], [2], [3], [4], [5]]);
  });

  it('makes the next move, and leaves the last one, when both strips are dragged on', () => {
    const { result, open, stopOn, save, lineUp } = start([]);
    open();
    [2, 5, 8].forEach((at) => {
      stopOn(at, at + 1);
      expect(lineUp()).toMatchObject({ number: null, clashes: [] });
      save();
    });
    expect(result.current.moves.map(({ at }) => at)).toEqual([2, 5, 8].map((a) => ({ a, b: a + 1 })));
    // A few frames, or one video only, is still a correction.
    stopOn(8.3, 9.3);
    expect(lineUp()).toMatchObject({ number: 3, changed: true });
    act(() => lineUp().seek.a(6));
    expect(lineUp()).toMatchObject({ number: 3, changed: true });
    // A climber who went much faster than the other is on the next move too.
    stopOn(8.4, 12);
    expect(lineUp().number).toBeNull();
    // Too far and back again was a correction after all.
    stopOn(8.3, 9.3);
    expect(lineUp()).toMatchObject({ number: 3, changed: true, clashes: [] });
  });

  it('starts without anything in the way when one climber waits at a move', () => {
    const slower: LinedUpMove[] = [
      { id: 'one', at: { a: 5, b: 5 }, ghost: LOW },
      { id: 'two', at: { a: 7, b: 15 }, ghost: HIGH },
    ];
    const { result, go, lineUp, open, save, ids } = start(slower, { a: 20, b: 30 });
    go(10);
    expect(spots()).toEqual([7, 10]);
    const shown = result.current.synced.ghost.get();
    open();
    expect(lineUp()).toMatchObject({ at: { a: 6, b: 10 }, clashes: [] });
    expect(spots()).toEqual([6, 10]);
    expect(result.current.synced.ghost.get()).toEqual(shown);
    save();
    expect(ids()).toEqual(['one', 'new 1', 'two']);
  });

  it('replaces the move that is in the way, and brings it back with Undo', () => {
    const { result, open, stopOn, save, lineUp, ids } = start(MOVES);
    open();
    // Before the second move in one video, after it in the other.
    stopOn(8, 12);
    expect(lineUp()).toMatchObject({ number: null, clashes: [2] });
    // The move it replaces lends its ghost.
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
    save();
    expect(ids()).toEqual(['one', 'new 1']);
    expect(result.current.moves[1]).toEqual({ id: 'new 1', at: { a: 8, b: 12 }, ghost: HIGH });
    expect(lineUp()).toMatchObject({ number: 2, clashes: [], done: { did: 'replaced', numbers: [2] } });

    act(() => lineUp().undo());
    expect(result.current.moves).toEqual(MOVES);
    // Back to the spot that was not lined up yet, so nothing is lost either way.
    expect(lineUp()).toMatchObject({ at: { a: 8, b: 12 }, number: null, changed: true, clashes: [2], done: null });
  });

  it('says nothing about a move in the way until the finger lifts', () => {
    const { open, stopOn, lineUp } = start(MOVES);
    open();
    act(() => {
      lineUp().onHold.a(true);
      lineUp().onHold.b(true);
    });
    stopOn(8, 12);
    act(() => lineUp().onHold.a(false));
    expect(lineUp().clashes).toEqual([]);
    act(() => lineUp().onHold.b(false));
    expect(lineUp().clashes).toEqual([2]);
  });

  it('changes a move, and takes that back', () => {
    const { result, go, open, stopOn, save, lineUp } = start(MOVES);
    go(10);
    open();
    expect(lineUp()).toMatchObject({ number: 2, changed: false });
    stopOn(8, 12);
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
    expect(lineUp()).toMatchObject({ number: 2, changed: true, clashes: [] });
    save();
    expect(result.current.moves).toEqual([MOVES[0], { ...MOVES[1], at: { a: 8, b: 12 } }]);
    expect(lineUp().done).toMatchObject({ did: 'changed', number: 2 });
    act(() => lineUp().undo());
    expect(result.current.moves).toEqual(MOVES);
    expect(spots()).toEqual([8, 12]);
  });

  it('removes a move where it stands, and brings it back', () => {
    const { result, open, lineUp, save, ids, lined } = start(MOVES);
    open();
    act(() => lineUp().goToMove(1));
    expect(spots()).toEqual([10, 10]);
    act(() => lineUp().remove());
    expect(ids()).toEqual(['one']);
    expect(lineUp()).toMatchObject({ at: { a: 10, b: 10 }, number: null, done: { did: 'removed' } });
    act(() => lineUp().undo());
    expect(result.current.moves).toEqual(MOVES);
    expect(lineUp().number).toBe(2);
    expect(lined).not.toHaveBeenCalled();

    // Lining up the same spot again makes a move of its own.
    act(() => lineUp().remove());
    save();
    expect(ids()).toEqual(['one', 'new 3']);
  });
});

describe('a video under a finger', () => {
  const scrubbing = () =>
    ['mine.mov', 'theirs.mp4'].map((file) => newest(file).scrubbingModeOptions.scrubbingModeEnabled);

  it('knows it, until the last finger lifts', () => {
    const { open, lineUp } = start(MOVES);
    open();
    act(() => lineUp().onHold.a(true));
    expect([scrubbing(), lineUp().isHeld]).toEqual([[true, false], true]);
    act(() => lineUp().onHold.both(true));
    expect(scrubbing()).toEqual([true, true]);
    act(() => lineUp().onHold.both(false));
    expect(scrubbing()).toEqual([true, false]);
    act(() => lineUp().onHold.a(false));
    expect([scrubbing(), lineUp().isHeld]).toEqual([[false, false], false]);
  });

  it('can play again after Done, whatever a finger still does', () => {
    const { result, land, open, lineUp } = start(MOVES);
    open();
    const { onHold, finish } = lineUp();
    act(() => onHold.b(true));
    act(finish);
    act(() => onHold.b(true));
    land();
    expect(scrubbing()).toEqual([false, false]);
    expect(result.current.synced.view.phase).toBe('running');
  });

  it('gives its strip up at once when anything else decides where it is', () => {
    const { open, lineUp, stopOn, save } = start(MOVES);
    open();
    const stopAt = vi.fn<(at: number) => void>();
    const forget = lineUp().onStrip.b(stopAt);
    stopOn(7, 8);
    expect(stopAt).not.toHaveBeenCalled();
    save();
    expect(stopAt).toHaveBeenLastCalledWith(8);
    act(() => {
      lineUp().goToMove(0);
      // Not with the next drawing. A coasting strip would seek again before that.
      expect(stopAt).toHaveBeenLastCalledWith(5);
    });
    act(() => lineUp().seekBoth(15));
    act(() => lineUp().goToMove(0));
    act(() => lineUp().remove());
    act(() => lineUp().undo());
    expect(stopAt).toHaveBeenCalledTimes(6);
    forget();
    act(() => lineUp().goToMove(0));
    expect(stopAt).toHaveBeenCalledTimes(6);
  });

  it('goes back to the frame that was lined up when it had just coasted on', () => {
    const { result, open, stopOn, save } = start(MOVES);
    open();
    stopOn(7, 8);
    newest('theirs.mp4').currentTime = 8.1;
    save();
    expect(result.current.moves[1].at).toEqual({ a: 7, b: 8 });
    expect(spots()).toEqual([7, 8]);
  });
});

describe('the scrubber that moves both videos', () => {
  it('lands on a lined-up move, and on a new spot everywhere else', () => {
    const { open, lineUp } = start(MOVES);
    open();
    act(() => lineUp().seekBoth(10.05));
    expect(lineUp()).toMatchObject({ number: 2, at: { a: 10, b: 10 } });
    act(() => lineUp().seekBoth(7));
    expect(lineUp()).toMatchObject({ number: null, at: { a: 7, b: 7 } });
    act(() => lineUp().seekBoth(99));
    expect(spots()).toEqual([20 - FRAME_SECONDS, 20 - FRAME_SECONDS]);
  });

  it('keeps two videos together that were matched by hand but not lined up', () => {
    const { result, open, stopOn, lineUp } = start([]);
    open();
    stopOn(3, 8);
    expect(lineUp().course.dots).toEqual([]);
    const { playhead, course } = lineUp();
    expect(playhead.get()).toBe(8);
    act(() => lineUp().seekBoth(12));
    expect(spots()).toEqual([7, 12]);
    act(() => lineUp().seekBoth(14));
    expect(spots()).toEqual([9, 14]);
    // Its own clock has not moved along with the drag.
    expect(lineUp().course).toBe(course);
    expect(result.current.moves).toEqual([]);
  });

  it('keeps a dot for every lined-up move, whatever was matched by hand', () => {
    const { open, stopOn, lineUp } = start(MOVES);
    open();
    stopOn(12, 15);
    expect(lineUp().course.dots).toEqual([5, 10]);
    stopOn(2, 4);
    // The start of the climb is a second later in one video, and so is everything after it.
    expect(lineUp().course.dots).toEqual([7, 12]);
    act(() => lineUp().seekBoth(12));
    expect(lineUp().number).toBe(2);
  });
});

describe('the ghost of a move', () => {
  it('goes where the moves around it put it', () => {
    const { result, open, stopOn, save } = start(MOVES);
    open();
    stopOn(7.5);
    const halfway = { x: 0.15, y: 0.05, scale: 1.1, turn: 2.5 };
    expect(result.current.synced.ghost.get()).toEqual(halfway);
    save();
    expect(result.current.moves[1]).toEqual({ id: 'new 1', at: { a: 7.5, b: 7.5 }, ghost: halfway });
  });

  it('is the move’s own again after dragging away from it and back', () => {
    const { result, open, stopOn, lineUp } = start(MOVES);
    open();
    act(() => lineUp().goToMove(1));
    stopOn(7.5);
    expect(result.current.synced.ghost.get()).not.toEqual(HIGH);
    stopOn(9.9);
    expect(lineUp().number).toBe(2);
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
  });

  it('stays where fingers put it, for that move only', () => {
    const { result, open, stopOn, save, lineUp } = start(MOVES);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    open();
    act(() => {
      result.current.synced.ghost.value = byHand;
      lineUp().onPlace(byHand);
    });
    stopOn(7);
    expect(result.current.synced.ghost.get()).toEqual(byHand);
    save();
    expect(result.current.moves[1].ghost).toEqual(byHand);
    act(() => lineUp().seekBoth(15));
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
  });

  it('comes back by Undo as it was placed', () => {
    const { result, open, save, lineUp } = start(MOVES);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    open();
    act(() => lineUp().goToMove(0));
    act(() => {
      result.current.synced.ghost.value = byHand;
      lineUp().onPlace(byHand);
    });
    expect(lineUp()).toMatchObject({ number: 1, changed: true });
    save();
    expect(result.current.moves[0].ghost).toEqual(byHand);
    act(() => lineUp().goToMove(1));
    act(() => lineUp().undo());
    expect(result.current.moves).toEqual(MOVES);
    expect(result.current.synced.ghost.get()).toEqual(byHand);
  });
});
