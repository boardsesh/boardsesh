import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { placeMove, playheadFor, SIDES, timesAt, type LinedUpMove, type Side } from '@boardsesh/video-compare';
import { hapticSuccess } from '../../lib/haptics';
import type { SyncedPlayers } from './use-synced-players';

export type LineUp = {
  /** The move on screen, not saved yet. */
  draft: LinedUpMove;
  /** Its number, when it was lined up before. */
  changing: number | null;
  /** The number of the move it can't be next to, and why. */
  clash: { number: number; reason: 'close' | 'order' } | null;
  seek: Record<Side, (to: number) => void>;
  save: () => void;
  cancel: () => void;
};

/** Stops both videos on the same move, each moved on its own. */
export function useLineUp(
  { deck, view, timeline, players, ghost, moves, standBy, resume }: SyncedPlayers,
  onSave: (moves: LinedUpMove[]) => void,
): { lineUp: LineUp | null; open: () => void } {
  const [draft, setDraft] = useState<LinedUpMove | null>(null);
  const [cameFrom, setCameFrom] = useState(0);

  const { dot } = view;
  const open = useCallback(() => {
    const { playhead } = deck;
    const known = dot === null ? undefined : moves[dot];
    const next = known ?? { id: randomUUID(), at: timesAt(timeline, playhead), ghost: ghost.get() };
    setCameFrom(playhead);
    standBy();
    ghost.value = next.ghost;
    SIDES.forEach((side) => {
      players[side].currentTime = next.at[side];
    });
    setDraft(next);
  }, [deck, dot, moves, timeline, ghost, standBy, players]);

  const seek = useMemo(() => {
    const seekIn = (side: Side) => (to: number) => {
      players[side].currentTime = to;
      setDraft((shown) => shown && { ...shown, at: { ...shown.at, [side]: to } });
    };
    return { a: seekIn('a'), b: seekIn('b') };
  }, [players]);
  const save = useCallback(() => {
    if (!draft) {
      return;
    }
    const placed = placeMove(moves, { ...draft, ghost: ghost.get() });
    if (!placed.ok) {
      return;
    }
    hapticSuccess();
    onSave(placed.moves);
    resume((next) => playheadFor(next, 'a', draft.at.a), true);
    setDraft(null);
  }, [draft, moves, ghost, onSave, resume]);
  const cancel = useCallback(() => {
    resume(() => cameFrom, false);
    setDraft(null);
  }, [resume, cameFrom]);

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
    const placed = placeMove(moves, draft);
    return {
      draft,
      changing: numberOf(draft.id) || null,
      clash: placed.ok ? null : { number: numberOf(placed.clash.id), reason: placed.reason },
      seek,
      save,
      cancel,
    };
  }, [draft, moves, seek, save, cancel]);
  return { lineUp, open };
}
