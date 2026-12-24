// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mirrorGhosts, type GhostPlacement, type LinedUpMove } from '@boardsesh/video-compare';

vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('react-native-reanimated', async () => (await import('./fake-reanimated')).reanimated);
vi.mock('expo-video', async () => (await import('./fake-video')).expoVideo);
const { made } = vi.hoisted(() => ({ made: { count: 0 } }));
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
  const { result } = renderHook(() => {
    const [moves, setMoves] = useState(first);
    const synced = useSyncedPlayers(SOURCES, seconds, moves, FROM_THE_START);
    return { moves, setMoves, synced, ...useLineUp(synced, setMoves) };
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
  const stopBothOn = (at: number) => {
    act(() => lineUp().seek.a(at));
    act(() => lineUp().seek.b(at));
  };
  return { result, land, go, lineUp, stopBothOn };
}
const spots = () => [newest('mine.mov').currentTime, newest('theirs.mp4').currentTime];

beforeEach(() => {
  players.length = 0;
  made.count = 0;
});
afterEach(cleanup);

describe('lining up a move', () => {
  it('gives a new move the ghost of where it is, not of where the step was opened', () => {
    const { result, go, lineUp, stopBothOn } = start(MOVES);
    go(1);
    act(() => result.current.open());
    stopBothOn(7.5);
    const halfway = { x: 0.15, y: 0.05, scale: 1.1, turn: 2.5 };
    expect(result.current.synced.ghost.get()).toEqual(halfway);
    act(() => lineUp().save());
    expect(result.current.moves[1]).toEqual({ id: 'new 1', at: { a: 7.5, b: 7.5 }, ghost: halfway });

    go(1);
    act(() => result.current.open());
    stopBothOn(15);
    act(() => lineUp().save());
    expect(result.current.moves.at(-1)?.ghost).toEqual(HIGH);
  });

  it('goes by the climber who is still moving, not by the one who waits', () => {
    const slower: LinedUpMove[] = [
      { id: 'one', at: { a: 5, b: 5 }, ghost: LOW },
      { id: 'two', at: { a: 7, b: 15 }, ghost: HIGH },
    ];
    const { result, go, lineUp } = start(slower, { a: 20, b: 30 });
    go(10);
    const shown = result.current.synced.ghost.get();
    expect(shown.x).toBeCloseTo(0.15);
    act(() => result.current.open());
    expect(lineUp().draft.at).toEqual({ a: 7, b: 10 });
    expect(result.current.synced.ghost.get()).toEqual(shown);
    act(() => lineUp().seek.a(6));
    act(() => lineUp().save());
    expect(result.current.moves[1]).toMatchObject({ at: { a: 6, b: 10 }, ghost: shown });
  });

  it('leaves the ghost where fingers put it, wherever the videos go next', () => {
    const { result, go, lineUp, stopBothOn } = start(MOVES);
    const byHand = { x: -0.2, y: 0, scale: 0.8, turn: 12 };
    go(1);
    act(() => result.current.open());
    act(() => {
      lineUp().onPlace();
      result.current.synced.ghost.value = byHand;
    });
    stopBothOn(7);
    expect(result.current.synced.ghost.get()).toEqual(byHand);
    act(() => lineUp().save());
    expect(result.current.moves[1].ghost).toEqual(byHand);

    // Placed for that move only. The next one starts from the moves around it again.
    go(1);
    act(() => result.current.open());
    stopBothOn(15);
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
  });

  it('keeps the ghost of a move whose moment changes', () => {
    const { result, go, lineUp } = start(MOVES);
    go(10);
    act(() => result.current.open());
    expect(lineUp().changing).toBe(2);
    act(() => lineUp().seek.a(8));
    act(() => lineUp().seek.b(12));
    expect(result.current.synced.ghost.get()).toEqual(HIGH);
    act(() => lineUp().save());
    expect(result.current.moves).toEqual([MOVES[0], { ...MOVES[1], at: { a: 8, b: 12 } }]);
  });

  it('plays on at the speed it had', () => {
    const { result, land, go, lineUp } = start(MOVES);
    act(() => result.current.synced.deck.setRate(0.5));
    go(7);
    act(() => result.current.open());
    act(() => lineUp().save());
    land();
    expect(result.current.synced.view).toMatchObject({ phase: 'running', rate: 0.5 });
    expect(players.map(({ playbackRate }) => playbackRate)).toEqual([0.5, 0.5]);
  });

  it('goes back to the same moment on Cancel, paused and still looping', () => {
    const { result, land, go, lineUp, stopBothOn } = start(MOVES);
    go(7);
    act(() => result.current.synced.deck.toggleLoop());
    land();
    act(() => result.current.synced.deck.toggle());
    act(() => result.current.open());
    stopBothOn(18);
    act(() => lineUp().cancel());
    expect(result.current.synced.view).toMatchObject({ phase: 'paused', loop: [5, 10] });
    expect(spots()).toEqual([7, 7]);
    expect(result.current.moves).toEqual(MOVES);
  });

  it('ignores a drag along a strip that is still on its way when the step closes', () => {
    const { result, go, lineUp } = start(MOVES);
    go(7);
    act(() => result.current.open());
    const { seek, cancel } = lineUp();
    act(cancel);
    act(() => seek.a(13));
    expect(spots()).toEqual([7, 7]);
    expect(result.current.lineUp).toBeNull();
  });

  it('stops on the last frame, and stays there after saving', () => {
    const { result, land, go, lineUp } = start([]);
    go(20);
    act(() => result.current.open());
    expect(spots()).toEqual([20 - FRAME_SECONDS, 20 - FRAME_SECONDS]);
    act(() => lineUp().save());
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
