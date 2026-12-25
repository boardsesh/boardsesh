/** The Line up step on two fake players, for its tests. Import it first: it stands in for the phone. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { GhostPlacement, LinedUpMove } from '@boardsesh/video-compare';

const { made, back } = vi.hoisted(() => ({ made: { count: 0 }, back: new Set<() => boolean>() }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      back.add(listener);
      return { remove: () => back.delete(listener) };
    },
  },
  Platform: { OS: 'ios' },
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
import { useLineUp } from '../use-line-up';
import { useSyncedPlayers } from '../use-synced-players';
import { becomes, newest, players } from './fake-video';

const SOURCES = { a: 'mine.mov', b: 'theirs.mp4' };
const STATED = { a: 20, b: 20 };
export const LOW: GhostPlacement = { x: 0, y: 0, scale: 1, turn: 0 };
export const HIGH: GhostPlacement = { x: 0.3, y: 0.1, scale: 1.2, turn: 5 };
const move = (id: string, at: number, ghost: GhostPlacement): LinedUpMove => ({ id, at: { a: at, b: at }, ghost });
export const MOVES = [move('one', 5, LOW), move('two', 10, HIGH)];

/** Both videos loaded and lined up on `first`, with the moves kept like the screen keeps them. */
export function start(first: LinedUpMove[], seconds = STATED) {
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
export const spots = () => [newest('mine.mov').currentTime, newest('theirs.mp4').currentTime];

beforeEach(() => {
  players.length = 0;
  made.count = 0;
  back.clear();
});
afterEach(cleanup);

export { back };
