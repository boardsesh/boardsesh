// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mirrorGhosts, type GhostPlacement, type LinedUpMove } from '@boardsesh/video-compare';

const { made, back } = vi.hoisted(() => ({ made: { count: 0 }, back: new Set<() => boolean>() }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      back.add(listener);
      return { remove: () => back.delete(listener) };
    },
  },
}));
vi.mock('react-native-reanimated', async () => (await import('./fake-reanimated')).reanimated);
vi.mock('expo-video', async () => (await import('./fake-video')).expoVideo);
vi.mock('expo-crypto', () => ({
  randomUUID: () => {
    made.count += 1;
    return `new ${made.count}`;
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: () => {} }));

import { FROM_THE_START } from '../compare-deck';
import { FRAME_SECONDS } from '../frames';
import { useLineUp } from '../use-line-up';
import { useSyncedPlayers } from '../use-synced-players';
import { becomes, newest, players } from './fake-video';

const SOURCES = { a: 'mine.mov', b: 'theirs.mp4' };
const STATED = { a: 20, b: 20 };
const LOW: GhostPlacement = { x: 0, y: 0, scale: 1, turn: 0 };
const HIGH: GhostPlacement = { x: 0.3, y: 0.1, scale: 1.2, turn: 5 };
const move = (id: string, at: number, ghost: GhostPlacement): LinedUpMove => ({ id, at: { a: at, b: at }, ghost });
const MOVES = [move('one', 5, LOW), move('two', 10, HIGH)];

/** Both videos loaded and lined up on `first`, with the moves kept like the screen keeps them. */
function start(first: LinedUpMove[], seconds = STATED) {
  const lined = vi.fn();
  const onFinish = vi.fn<(count: number) => void>();
  const { result } = renderHook(() => {
    const [moves, setMoves] = useState(first);
    const onLinedUp = (next: LinedUpMove[]) => {
      lined(next.length);
      setMoves(next);
    };
    const synced = useSyncedPlayers(SOURCES, seconds, moves, FROM_THE_START);
    return { moves, setMoves, synced, ...useLineUp(synced, { onLinedUp, onMoves: setMoves, onFinish }) };
  });
  /** Both players say they are where they were sent. */
  const land = () => act(() => players.forEach((player) => player.emit('timeUpdate')));
  becomes('mine.mov', 'readyToPlay', seconds.a);
  becomes('theirs.mp4', 'readyToPlay', seconds.b);
  land();
  const go = (to: number) => {
    act(() => result.current.synced.deck.seek(to));
    land();
  };
  const lineUp = () => {
    if (!result.current.lineUp) {
      throw new Error('not lining up');
    }
    return result.current.lineUp;
  };
  const open = () => act(() => result.current.open());
  const stopOn = (a: number, b = a) => {
    act(() => lineUp().seek.a(a));
    act(() => lineUp().seek.b(b));
  };
  const save = () => act(() => lineUp().save());
  const ids = () => result.current.moves.map(({ id }) => id);
  return { result, land, go, lineUp, open, stopOn, save, ids, lined, onFinish };
}
const spots = () => [newest('mine.mov').currentTime, newest('theirs.mp4').currentTime];

beforeEach(() => {
  players.length = 0;
  made.count = 0;
  back.clear();
});
afterEach(cleanup);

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

  it('stays where fingers put it, for that move only', () => {
    const { result, open, stopOn, save, lineUp } = start(MOVES);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    open();
    act(() => {
      lineUp().onPlace();
      result.current.synced.ghost.value = byHand;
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
      lineUp().onPlace();
      result.current.synced.ghost.value = byHand;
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

  it('keeps a match on Done after scrubbing on to check it, with its ghost', () => {
    const { result, land, open, stopOn, lineUp, onFinish } = start([]);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    open();
    stopOn(3, 8);
    act(() => {
      result.current.synced.ghost.value = byHand;
      lineUp().onPlace();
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
