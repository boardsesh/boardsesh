import { fileTime } from './player-trim';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import {
  clashesWith,
  ghostAt,
  guessAt,
  hasLeft,
  moveOn,
  playheadForBoth,
  settleMove,
  SIDES,
  timesAt,
  type GhostPlacement,
  type LinedUpMove,
  type Side,
  type SideTimes,
} from '@boardsesh/video-compare';
import { hapticSuccess } from '../../lib/haptics';
import { lastFrameOf } from './frames';
import { useLineUpCourse, type LineUpCourse } from './use-line-up-course';
import { useLineUpHolds, type Holds, type Strips } from './use-line-up-holds';
import { useMatchPreview } from './use-match-preview';
import type { SyncedPlayers } from './use-synced-players';

/** What the last tap did, with the numbers it did it to. */
export type LineUpDone =
  | { did: 'linedUp'; number: number; isOnly?: boolean }
  | { did: 'changed'; number: number }
  | { did: 'replaced'; numbers: readonly number[] }
  | { did: 'removed' };

/** Where both videos stand. */
type Shown = {
  move: LinedUpMove;
  /** Something was moved by hand since the climber came here. */
  changed: boolean;
  /** Done lines it up as well. Not after Undo: that match was just taken back. */
  keep: boolean;
  /** Fingers moved the ghost, so it stays where they put it. */
  ghostByHand: boolean;
  /** The lined-up move this was dragged from, and what it becomes once it has left that. */
  from?: { move: LinedUpMove; next: string };
};
type Undoable = LineUpDone & { before: { moves: readonly LinedUpMove[]; shown: Shown } };

const untouched = (move: LinedUpMove): Shown => ({ move, changed: false, keep: false, ghostByHand: false });
/** One list for every time there are none, so nothing draws again for it. */
const NO_CLASHES: readonly number[] = [];

export type LineUp = {
  at: SideTimes;
  /** The number of the lined-up move on screen, or null on a new spot. */
  number: number | null;
  changed: boolean;
  /** Done lines this spot up as well. */
  keep: boolean;
  /** Numbers of the moves this spot would replace. Empty while a finger is still dragging. */
  clashes: readonly number[];
  done: LineUpDone | null;
  moves: readonly LinedUpMove[];
  /** What the scrubber that moves both videos runs on. */
  course: LineUpCourse;
  playhead: SharedValue<number>;
  isHeld: boolean;
  /** Each strip says here how to stop it. */
  onStrip: Strips;
  /** Both videos are going through the match on screen, over and over. */
  isPlaying: boolean;
  togglePlay: () => void;
  /** How fast it goes through the match. */
  speed: number;
  setSpeed: (rate: number) => void;
  /** One video on its own. */
  seek: Record<Side, (to: number) => void>;
  /** Both videos, to a moment on the course. */
  seekBoth: (to: number) => void;
  goToMove: (index: number) => void;
  onHold: Holds;
  /** Fingers started to move the ghost, or are done. */
  onPlace: (placed: GhostPlacement) => void;
  save: () => void;
  remove: () => void;
  undo: () => void;
  /** Keeps what was matched by hand and plays on from here. */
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
  const cameFrom = useRef({ timeline, playhead: 0 });
  // Read by drags that are still on their way when the step closes.
  const lining = useRef(false);
  const { isPlaying, play, stop, speed, setSpeed } = useMatchPreview({ deck, players, seconds });
  // Before a finger takes a video, both are back on the match.
  const { isHeld, onHold, letGo, onStrip, stopStrips } = useLineUpHolds(players, lining, stop);

  const index = shown ? moves.findIndex(({ id }) => id === shown.move.id) : -1;
  const isNew = shown !== null && index === -1;
  const at = shown?.move.at;
  // A lined-up move that is being changed keeps its old place on the course until it is saved.
  const corrected = isNew && shown.keep && !isHeld ? shown.move : null;
  const { course, kept, forget } = useLineUpCourse({ seconds, moves, timeline, corrected });
  // Back on the move it was dragged from, so it was never another one.
  const returned = shown?.from && shown.from.move.id === shown.move.id ? shown.from.next : null;
  useEffect(() => {
    if (returned) {
      forget(returned);
    }
  }, [returned, forget]);
  const playhead = useSharedValue(0);
  useEffect(() => {
    if (at) {
      playhead.value = playheadForBoth(course.timeline, at);
    }
  }, [at, course, playhead]);

  const show = useCallback(
    (next: Shown) => {
      // First, because they can still be on their way somewhere else.
      stopStrips(next.move.at);
      stop();
      ghost.value = next.move.ghost;
      SIDES.forEach((side) => {
        players[side].currentTime = fileTime(players[side], next.move.at[side]);
      });
      setShown(next);
    },
    [ghost, players, stop, stopStrips],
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
    letGo();
    show(untouched(known ?? spotAt({ timeline, dots: timeline.dots }, from, randomUUID())));
  }, [deck, dot, moves, timeline, standBy, forget, letGo, show, spotAt]);

  const seek = useMemo(() => {
    const seekIn = (side: Side) => (to: number) => {
      if (!lining.current) {
        return;
      }
      stop();
      players[side].currentTime = fileTime(players[side], to);
      setShown((last) => {
        if (!last) {
          return last;
        }
        const next = { ...last.move, at: { ...last.move.at, [side]: to } };
        // Dragging both on to the next move must not take the last one along. Coming back to it still counts.
        const saved = last.from?.move ?? moves.find(({ id }) => id === next.id);
        const from = saved && { move: saved, next: last.from?.next ?? randomUUID() };
        const dragged = () => (from && hasLeft(from.move.at, next.at) ? from.next : from?.move.id);
        return { ...last, changed: true, keep: true, from, move: { ...next, id: dragged() ?? next.id } };
      });
    };
    return { a: seekIn('a'), b: seekIn('b') };
  }, [players, moves, stop]);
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
        forget();
        show(untouched(moves[to]));
      }
    },
    [moves, forget, show],
  );
  const onPlace = useCallback(
    (placed: GhostPlacement) => {
      stop();
      setShown(
        (last) =>
          last && { ...last, changed: true, keep: true, ghostByHand: true, move: { ...last.move, ghost: placed } },
      );
    },
    [stop],
  );

  const clashes = useMemo(() => (shown ? clashesWith(moves, shown.move) : []), [moves, shown]);
  const clashNumbers = useMemo(
    () => (isHeld || clashes.length === 0 ? NO_CLASHES : clashes.map((move) => moves.indexOf(move) + 1)),
    [isHeld, clashes, moves],
  );
  // A lined-up move has its own. A new spot has the ghost where the moves around it put it, or where the move it is
  // about to replace had it, until the climber places it. Split never shows it.
  const inherited = clashes.at(0)?.ghost;
  const follows = shown !== null && !shown.ghostByHand;
  const own = index === -1 ? undefined : moves[index].ghost;
  useEffect(() => {
    if (follows && at) {
      const next = own ?? inherited ?? ghostAt(moves, timeline.dots, playheadForBoth(timeline, at));
      ghost.value = next;
      setShown((last) => last && { ...last, move: { ...last.move, ghost: next } });
    }
  }, [follows, at, own, inherited, moves, timeline, ghost]);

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
    const number = next.indexOf(move) + 1;
    const how = (): LineUpDone => {
      if (replaced.length > 0) {
        return { did: 'replaced', numbers: replaced.map((old) => moves.indexOf(old) + 1) };
      }
      return isNew ? { did: 'linedUp', number, isOnly: next.length === 1 } : { did: 'changed', number };
    };
    hapticSuccess();
    forget();
    setDone({ ...how(), before: { moves, shown: before } });
    // Also seeks: a strip that coasts can be a frame ahead of what is saved.
    show(untouched(move));
    onLinedUp(next);
  }, [settle, moves, isNew, forget, show, onLinedUp]);
  const remove = useCallback(() => {
    if (!shown || index === -1) {
      return;
    }
    const removed = moves[index];
    forget();
    setDone({ did: 'removed', before: { moves, shown: untouched(removed) } });
    // The videos stay where they are. Lining up here again makes a new move.
    show(untouched({ ...shown.move, id: randomUUID() }));
    onMoves(moves.filter((move) => move !== removed));
  }, [shown, index, moves, forget, show, onMoves]);
  const undo = useCallback(() => {
    if (done) {
      forget();
      setDone(null);
      show({ ...done.before.shown, keep: false });
      onMoves([...done.before.moves]);
    }
  }, [done, forget, show, onMoves]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      stop();
    } else if (shown) {
      // A strip that still coasts stops, and its player can play again.
      stopStrips(shown.move.at);
      letGo();
      play(shown.move.at);
    }
  }, [isPlaying, shown, stop, stopStrips, letGo, play]);

  const leave = useCallback(() => {
    lining.current = false;
    stop();
    // Before anything plays: a player can't while it thinks a finger is on it.
    letGo();
    setShown(null);
    setDone(null);
  }, [letGo, stop]);
  const finish = useCallback(() => {
    const settled = settle();
    if (!settled) {
      return;
    }
    const { before, move } = settled;
    // Scrubbing on to check a match leaves it behind, but it still counts next to what is on screen.
    const isLoose = kept !== null && (!before.keep || clashesWith([kept], move).length === 0);
    const known = isLoose ? settleMove(moves, kept).moves : moves;
    const next = before.keep ? settleMove(known, move).moves : known;
    if (next !== moves) {
      hapticSuccess();
      onLinedUp([...next]);
    }
    resume((clock) => playheadForBoth(clock, move.at), true);
    onFinish(next.length);
    leave();
  }, [settle, kept, moves, onLinedUp, resume, onFinish, leave]);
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
    keep: shown.keep,
    clashes: clashNumbers,
    done,
    moves,
    course,
    playhead,
    isHeld,
    onStrip,
    isPlaying,
    togglePlay,
    speed,
    setSpeed,
    seek,
    seekBoth,
    goToMove,
    onHold,
    onPlace,
    save,
    remove,
    undo,
    finish,
    close,
  };
  return { lineUp, open };
}
