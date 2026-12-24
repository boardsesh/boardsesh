import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { ghostAt, placeMove, playheadFor, SIDES, timesAt, type LinedUpMove, type Side } from '@boardsesh/video-compare';
import { hapticSuccess } from '../../lib/haptics';
import { lastFrameOf } from './frames';
import type { SyncedPlayers } from './use-synced-players';

export type LineUp = {
  /** The move on screen, not saved yet. */
  draft: LinedUpMove;
  /** Its number, when it was lined up before. */
  changing: number | null;
  /** The number of the move it can't be next to, and why. */
  clash: { number: number; reason: 'close' | 'order' } | null;
  seek: Record<Side, (to: number) => void>;
  /** Fingers moved the ghost, so from here on it stays where they put it. */
  onPlace: () => void;
  save: () => void;
  cancel: () => void;
};

/** Stops both videos on the same move, each moved on its own. */
export function useLineUp(
  { deck, view, timeline, players, seconds, ghost, moves, standBy, resume }: SyncedPlayers,
  onSave: (moves: LinedUpMove[]) => void,
): { lineUp: LineUp | null; open: () => void } {
  const [draft, setDraft] = useState<LinedUpMove | null>(null);
  const [cameFrom, setCameFrom] = useState(0);
  // Read by drags that are still on their way when the step closes.
  const lining = useRef(false);
  const placed = useRef(false);
  const close = useCallback(() => {
    lining.current = false;
    setDraft(null);
  }, []);

  const { dot } = view;
  const open = useCallback(() => {
    const { playhead } = deck;
    const known = dot === null ? undefined : moves[dot];
    const { a, b } = timesAt(timeline, playhead);
    const next = known ?? {
      id: randomUUID(),
      at: { a: Math.min(a, lastFrameOf(seconds.a)), b: Math.min(b, lastFrameOf(seconds.b)) },
      ghost: ghostAt(moves, timeline.dots, playhead),
    };
    lining.current = true;
    placed.current = false;
    setCameFrom(playhead);
    standBy();
    ghost.value = next.ghost;
    SIDES.forEach((side) => {
      players[side].currentTime = next.at[side];
    });
    setDraft(next);
  }, [deck, dot, moves, timeline, seconds, ghost, standBy, players]);
  const onPlace = useCallback(() => {
    placed.current = true;
  }, []);

  const seek = useMemo(() => {
    const seekIn = (side: Side) => (to: number) => {
      if (!lining.current) {
        return;
      }
      players[side].currentTime = to;
      setDraft((shown) => shown && { ...shown, at: { ...shown.at, [side]: to } });
    };
    return { a: seekIn('a'), b: seekIn('b') };
  }, [players]);
  // A new move starts with the ghost where the moves around it put it. That
  // changes along the video, until the climber places it. Split never shows it.
  const isNew = draft !== null && !moves.some(({ id }) => id === draft.id);
  const ownTime = draft?.at.a;
  useEffect(() => {
    if (isNew && ownTime !== undefined && !placed.current) {
      const between = ghostAt(moves, timeline.dots, playheadFor(timeline, 'a', ownTime));
      ghost.value = between;
      setDraft((shown) => shown && { ...shown, ghost: between });
    }
  }, [isNew, ownTime, moves, timeline, ghost]);
  const save = useCallback(() => {
    if (!draft) {
      return;
    }
    const result = placeMove(moves, placed.current ? { ...draft, ghost: ghost.get() } : draft);
    if (!result.ok) {
      return;
    }
    hapticSuccess();
    onSave(result.moves);
    resume((next) => playheadFor(next, 'a', draft.at.a), true);
    close();
  }, [draft, moves, ghost, onSave, resume, close]);
  const cancel = useCallback(() => {
    resume(() => cameFrom, false);
    close();
  }, [resume, cameFrom, close]);

  // Android's Back leaves this step first, not the whole screen.
  const active = draft !== null;
  useEffect(() => {
    if (!active) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      cancel();
      return true;
    });
    return () => back.remove();
  }, [active, cancel]);

  const lineUp = useMemo(() => {
    if (!draft) {
      return null;
    }
    const numberOf = (id: string) => moves.findIndex((move) => move.id === id) + 1;
    const result = placeMove(moves, draft);
    return {
      draft,
      changing: numberOf(draft.id) || null,
      clash: result.ok ? null : { number: numberOf(result.clash.id), reason: result.reason },
      seek,
      onPlace,
      save,
      cancel,
    };
  }, [draft, moves, seek, onPlace, save, cancel]);
  return { lineUp, open };
}
