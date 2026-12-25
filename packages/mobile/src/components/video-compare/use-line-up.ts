import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  clashesWith,
  ghostAt,
  guessAt,
  moveOn,
  playheadForBoth,
  settleMove,
  SIDES,
  timesAt,
  type LinedUpMove,
  type Side,
  type SideTimes,
} from '@boardsesh/video-compare';
import { hapticSuccess } from '../../lib/haptics';
import { lastFrameOf } from './frames';
import { useLineUpCourse, type LineUpCourse } from './use-line-up-course';
import type { SyncedPlayers } from './use-synced-players';

/** What the last tap did, with the numbers it did it to. */
export type LineUpDone =
  | { did: 'linedUp' | 'changed'; number: number }
  | { did: 'replaced'; numbers: readonly number[] }
  | { did: 'removed' };

/** Where both videos stand. */
type Shown = {
  move: LinedUpMove;
  /** Something was moved by hand since the climber came here. */
  changed: boolean;
  /** Fingers moved the ghost, so it stays where they put it. */
  ghostByHand: boolean;
};
type Undoable = LineUpDone & { before: { moves: readonly LinedUpMove[]; shown: Shown } };

const untouched = (move: LinedUpMove): Shown => ({ move, changed: false, ghostByHand: false });

export type LineUp = {
  at: SideTimes;
  /** The number of the lined-up move on screen, or null on a new spot. */
  number: number | null;
  changed: boolean;
  /** Numbers of the moves this spot would replace. Empty while a finger is still dragging. */
  clashes: readonly number[];
  done: LineUpDone | null;
  moves: readonly LinedUpMove[];
  /** What the scrubber that moves both videos runs on. */
  course: LineUpCourse;
  playhead: SharedValue<number>;
  /** One video on its own. */
  seek: Record<Side, (to: number) => void>;
  /** Both videos, to a moment on the course. */
  seekBoth: (to: number) => void;
  goToMove: (index: number) => void;
  onHold: (isHeld: boolean) => void;
  /** Fingers moved the ghost. */
  onPlace: () => void;
  save: () => void;
  remove: () => void;
  undo: () => void;
  /** Keeps what is on screen and plays on from there. */
  finish: () => void;
  /** Leaves out what was not lined up yet. The moves that were stay. */
  close: () => void;
};

type LineUpListener = {
  /** A move was lined up or changed. */
  onLinedUp: (moves: LinedUpMove[]) => void;
  /** Moves were removed or came back. */
  onMoves: (moves: LinedUpMove[]) => void;
  /** The climber is done, with this many moves. */
  onFinish: (count: number) => void;
};

/** Stops both videos on the same move, one move after the other. */
export function useLineUp(
  { deck, view, timeline, players, seconds, ghost, moves, standBy, resume }: SyncedPlayers,
  { onLinedUp, onMoves, onFinish }: LineUpListener,
): { lineUp: LineUp | null; open: () => void } {
  const [shown, setShown] = useState<Shown | null>(null);
  const [done, setDone] = useState<Undoable | null>(null);
  const [isHeld, setHeld] = useState(false);
  const cameFrom = useRef({ timeline, playhead: 0 });
  // Read by drags that are still on their way when the step closes.
  const lining = useRef(false);

  const index = shown ? moves.findIndex(({ id }) => id === shown.move.id) : -1;
  const isNew = shown !== null && index === -1;
  const at = shown?.move.at;
  // A lined-up move that is being changed keeps its old place on the course until it is saved.
  const corrected = isNew && shown.changed && !isHeld ? shown.move : null;
  const { course, forget } = useLineUpCourse({ seconds, moves, timeline, corrected });
  const playhead = useSharedValue(0);
  useEffect(() => {
    if (at) {
      playhead.value = playheadForBoth(course.timeline, at);
    }
  }, [at, course, playhead]);

  const show = useCallback(
    (next: Shown) => {
      ghost.value = next.move.ghost;
      SIDES.forEach((side) => {
        players[side].currentTime = next.move.at[side];
      });
      setShown(next);
    },
    [ghost, players],
  );
  /** A moment on a clock: the move that is lined up there, or a new spot. */
  const spotAt = useCallback(
    (clock: LineUpCourse, to: number, id: string): LinedUpMove => {
      const { a, b } = guessAt(clock.timeline, to);
      const guess = { a: Math.min(a, lastFrameOf(seconds.a)), b: Math.min(b, lastFrameOf(seconds.b)) };
      return moveOn(moves, guess) ?? { id, at: guess, ghost: ghostAt(moves, clock.dots, to) };
    },
    [moves, seconds],
  );

  const { dot } = view;
  const open = useCallback(() => {
    const { playhead: from } = deck;
    const known = dot === null ? undefined : moves[dot];
    lining.current = true;
    cameFrom.current = { timeline, playhead: from };
    standBy();
    forget();
    setDone(null);
    setHeld(false);
    show(untouched(known ?? spotAt({ timeline, dots: timeline.dots }, from, randomUUID())));
  }, [deck, dot, moves, timeline, standBy, forget, show, spotAt]);

  const seek = useMemo(() => {
    const seekIn = (side: Side) => (to: number) => {
      if (!lining.current) {
        return;
      }
      players[side].currentTime = to;
      setShown(
        (last) => last && { ...last, changed: true, move: { ...last.move, at: { ...last.move.at, [side]: to } } },
      );
    };
    return { a: seekIn('a'), b: seekIn('b') };
  }, [players]);
  const newId = isNew ? shown.move.id : null;
  const seekBoth = useCallback(
    (to: number) => {
      if (lining.current) {
        const within = Math.min(course.timeline.total, Math.max(0, to));
        show(untouched(spotAt(course, within, newId ?? randomUUID())));
      }
    },
    [course, newId, spotAt, show],
  );
  const goToMove = useCallback(
    (to: number) => {
      if (lining.current && moves[to]) {
        show(untouched(moves[to]));
      }
    },
    [moves, show],
  );
  const onPlace = useCallback(() => setShown((last) => last && { ...last, changed: true, ghostByHand: true }), []);

  const clashes = useMemo(() => (shown ? clashesWith(moves, shown.move) : []), [moves, shown]);
  // A new spot has the ghost where the moves around it put it, or where the move it is
  // about to replace had it, until the climber places it. Split never shows it.
  const inherited = clashes.at(0)?.ghost;
  const follows = isNew && !shown.ghostByHand;
  useEffect(() => {
    if (follows && at) {
      const next = inherited ?? ghostAt(moves, timeline.dots, playheadForBoth(timeline, at));
      ghost.value = next;
      setShown((last) => last && { ...last, move: { ...last.move, ghost: next } });
    }
  }, [follows, at, inherited, moves, timeline, ghost]);

  /** What there is once the spot on screen is lined up. */
  const settle = useCallback(() => {
    if (!shown) {
      return null;
    }
    const move = shown.ghostByHand ? { ...shown.move, ghost: ghost.get() } : shown.move;
    return { before: { ...shown, move }, move, ...settleMove(moves, move) };
  }, [shown, moves, ghost]);
  const save = useCallback(() => {
    const settled = settle();
    if (!settled) {
      return;
    }
    const { before, move, moves: next, replaced } = settled;
    const how: LineUpDone =
      replaced.length > 0
        ? { did: 'replaced', numbers: replaced.map((old) => moves.indexOf(old) + 1) }
        : { did: isNew ? 'linedUp' : 'changed', number: next.indexOf(move) + 1 };
    hapticSuccess();
    forget();
    setDone({ ...how, before: { moves, shown: before } });
    setShown(untouched(move));
    onLinedUp(next);
  }, [settle, moves, isNew, forget, onLinedUp]);
  const remove = useCallback(() => {
    if (!shown || index === -1) {
      return;
    }
    const removed = moves[index];
    forget();
    setDone({ did: 'removed', before: { moves, shown: untouched(removed) } });
    // The videos stay where they are. Lining up here again makes a new move.
    setShown({ ...shown, move: { ...shown.move, id: randomUUID() }, changed: false });
    onMoves(moves.filter((move) => move !== removed));
  }, [shown, index, moves, forget, onMoves]);
  const undo = useCallback(() => {
    if (done) {
      forget();
      setDone(null);
      show(done.before.shown);
      onMoves([...done.before.moves]);
    }
  }, [done, forget, show, onMoves]);

  const leave = useCallback(() => {
    lining.current = false;
    setShown(null);
    setDone(null);
  }, []);
  const finish = useCallback(() => {
    const settled = settle();
    if (!settled) {
      return;
    }
    const { before, move } = settled;
    if (before.changed) {
      hapticSuccess();
      onLinedUp(settled.moves);
    }
    resume((next) => playheadForBoth(next, move.at), true);
    onFinish(before.changed ? settled.moves.length : moves.length);
    leave();
  }, [settle, moves, onLinedUp, resume, onFinish, leave]);
  const close = useCallback(() => {
    const { timeline: before, playhead: from } = cameFrom.current;
    // Other moves make another clock, which shows the same frames at another time.
    resume((next) => (next === before ? from : playheadForBoth(next, timesAt(before, from))), false);
    leave();
  }, [resume, leave]);

  // Android's Back leaves this step first, not the whole screen.
  const active = shown !== null;
  useEffect(() => {
    if (!active) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [active, close]);

  if (!shown) {
    return { lineUp: null, open };
  }
  const lineUp: LineUp = {
    at: shown.move.at,
    number: index === -1 ? null : index + 1,
    changed: shown.changed,
    clashes: isHeld ? [] : clashes.map((move) => moves.indexOf(move) + 1),
    done,
    moves,
    course,
    playhead,
    seek,
    seekBoth,
    goToMove,
    onHold: setHeld,
    onPlace,
    save,
    remove,
    undo,
    finish,
    close,
  };
  return { lineUp, open };
}
