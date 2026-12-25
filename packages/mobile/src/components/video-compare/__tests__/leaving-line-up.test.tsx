// @vitest-environment jsdom
import { back, MOVES, spots, start } from './line-up-harness';
import { act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mirrorGhosts } from '@boardsesh/video-compare';
import { FRAME_SECONDS } from '../frames';
import { newest, players } from './fake-video';

describe('leaving', () => {
  it('keeps what is on screen on Done, and plays on from there at the speed it had', () => {
    const { result, land, open, stopOn, lineUp, onFinish } = start(MOVES);
    act(() => result.current.synced.deck.setRate(0.5));
    open();
    stopOn(7);
    act(() => lineUp().finish());
    land();
    expect(result.current.lineUp).toBeNull();
    expect(result.current.moves).toHaveLength(3);
    expect(onFinish).toHaveBeenCalledWith(3);
    expect(spots()).toEqual([7, 7]);
    expect(result.current.synced.view).toMatchObject({ phase: 'running', rate: 0.5 });
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([0.5, 0.5]);
  });

  it('lines up nothing on Done where nothing was moved', () => {
    const { result, open, lineUp, lined, onFinish } = start(MOVES);
    open();
    act(() => lineUp().seekBoth(7));
    act(() => lineUp().finish());
    expect(result.current.moves).toEqual(MOVES);
    expect(lined).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledWith(2);
  });

  it.each([
    ['a replacement', 0, 'replaced'],
    ['a change', 10, 'changed'],
  ])('leaves %s that was undone out on Done', (_what, from, did) => {
    const { result, go, open, stopOn, save, lineUp, onFinish } = start(MOVES);
    go(from);
    open();
    stopOn(8, 12);
    save();
    expect(lineUp().done).toMatchObject({ did });
    act(() => lineUp().undo());
    act(() => lineUp().finish());
    expect(result.current.moves).toEqual(MOVES);
    expect(onFinish).toHaveBeenCalledWith(2);
  });

  it.each([
    ['right away', false],
    ['after scrubbing on', true],
  ])('leaves a removed move out on Done, also when it was changed first, %s', (_when, scrubsOn) => {
    const { result, open, lineUp } = start(MOVES);
    open();
    act(() => lineUp().goToMove(1));
    act(() => lineUp().seek.a(10.3));
    act(() => lineUp().remove());
    if (scrubsOn) {
      act(() => lineUp().seekBoth(15));
    }
    act(() => lineUp().finish());
    expect(result.current.moves).toEqual([MOVES[0]]);
  });

  it('keeps a match next to a change made after it, and next to an Undo', () => {
    const { result, open, stopOn, save, lineUp, ids } = start(MOVES);
    open();
    act(() => lineUp().goToMove(0));
    act(() => lineUp().seek.a(5.3));
    save();
    act(() => lineUp().seekBoth(15));
    stopOn(14, 16);
    act(() => lineUp().goToMove(1));
    act(() => lineUp().undo());
    act(() => lineUp().goToMove(1));
    act(() => lineUp().seek.b(10.3));
    act(() => lineUp().finish());
    expect(ids().slice(0, 2)).toEqual(['one', 'two']);
    expect(result.current.moves.map(({ at }) => at)).toEqual([
      { a: 5, b: 5 },
      { a: 10, b: 10.3 },
      { a: 14, b: 16 },
    ]);
  });

  it('keeps a match on Done after scrubbing on to check it, with its ghost', () => {
    const { result, land, open, stopOn, lineUp, onFinish } = start([]);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    open();
    stopOn(3, 8);
    act(() => {
      result.current.synced.ghost.value = byHand;
      lineUp().onPlace(byHand);
    });
    act(() => lineUp().seekBoth(12));
    expect(lineUp().changed).toBe(false);
    act(() => lineUp().finish());
    land();
    expect(result.current.moves).toEqual([{ id: 'new 1', at: { a: 3, b: 8 }, ghost: byHand }]);
    expect(onFinish).toHaveBeenCalledWith(1);
    expect(spots()).toEqual([7, 12]);
  });

  it('plays on from where the climber is on Done, also outside the old loop', () => {
    const { result, land, go, lineUp, open } = start(MOVES);
    go(7);
    act(() => result.current.synced.deck.toggleLoop());
    land();
    open();
    act(() => lineUp().seekBoth(15));
    act(() => lineUp().finish());
    land();
    expect(result.current.synced.view).toMatchObject({ phase: 'running', loop: null });
    expect(spots()).toEqual([15, 15]);
  });

  it('goes back to the same moment on Close, paused and still looping', () => {
    const { result, land, go, lineUp, open, stopOn } = start(MOVES);
    go(7);
    act(() => result.current.synced.deck.toggleLoop());
    land();
    act(() => result.current.synced.deck.toggle());
    open();
    stopOn(18);
    act(() => lineUp().close());
    expect(result.current.synced.view).toMatchObject({ phase: 'paused', loop: [5, 10] });
    expect(spots()).toEqual([7, 7]);
    expect(result.current.moves).toEqual(MOVES);
  });

  it('keeps the moves that were lined up before Close, and the frame it was opened on', () => {
    const { result, go, lineUp, open, stopOn, save, ids } = start([]);
    go(12);
    open();
    stopOn(3, 8);
    save();
    act(() => lineUp().seek.a(19));
    act(() => lineUp().close());
    expect(ids()).toEqual(['new 1']);
    expect(result.current.synced.view.phase).toBe('paused');
    // Lined up five seconds apart now, so one of the two is where it was.
    expect(spots()[1] - spots()[0]).toBeCloseTo(5);
    expect(spots()).toContain(12);
  });

  it('takes Back on Android for Close, and the next Back for the screen', () => {
    const { result, open, stopOn } = start(MOVES);
    open();
    stopOn(7);
    let handled = false;
    act(() => {
      handled = [...back][0]();
    });
    expect(handled).toBe(true);
    expect(result.current.lineUp).toBeNull();
    expect(result.current.moves).toEqual(MOVES);
    expect(back.size).toBe(0);
  });

  it('ignores a drag that is still on its way when the step closes', () => {
    const { result, go, open, lineUp } = start(MOVES);
    go(7);
    open();
    const { seek, seekBoth, goToMove, close } = lineUp();
    act(close);
    act(() => {
      seek.a(13);
      seekBoth(13);
      goToMove(1);
    });
    expect(spots()).toEqual([7, 7]);
    expect(result.current.lineUp).toBeNull();
  });

  it('stops on the last frame, and stays there after Done', () => {
    const { result, land, go, open, lineUp, save } = start([]);
    go(20);
    open();
    expect(spots()).toEqual([20 - FRAME_SECONDS, 20 - FRAME_SECONDS]);
    save();
    act(() => lineUp().finish());
    land();
    expect(result.current.synced.view.phase).toBe('paused');
    expect(newest('mine.mov').currentTime).toBeCloseTo(20 - FRAME_SECONDS);
  });
});

describe('flipping a video', () => {
  it('turns the ghost over and leaves playing and looping alone', () => {
    const { result, land, go } = start(MOVES);
    go(7.5);
    act(() => result.current.synced.deck.toggleLoop());
    land();
    act(() => result.current.synced.deck.toggle());
    expect(result.current.synced.view.phase).toBe('running');
    act(() => result.current.setMoves(mirrorGhosts(MOVES)));
    expect(result.current.synced.view).toMatchObject({ phase: 'running', loop: [5, 10] });
    expect(players.every(({ playing }) => playing)).toBe(true);
    expect(result.current.synced.ghost.get()).toMatchObject({ x: -0.15, turn: -2.5 });
  });
});
