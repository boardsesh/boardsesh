import type { ComparedVideo } from '../../lib/video-compare/comparison';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import {
  buildTimeline,
  GHOST_AT_REST,
  ghostAt,
  usableMoves,
  type GhostPlacement,
  type LinedUpMove,
  type Side,
  type SideTimes,
  type Timeline,
} from '@boardsesh/video-compare';
import type { Opening } from './compare-deck';
import { GLIDE, preparePlayer, useDeck, type Playback } from './use-deck';

export type SyncedPlayers = Playback & {
  players: Record<Side, VideoPlayer>;
  ghost: SharedValue<GhostPlacement>;
  /** The saved moves that fit these videos, one for each dot. */
  moves: readonly LinedUpMove[];
  /** How long each video really is. */
  seconds: SideTimes;
  /** Pauses both and lets go of them, so each can be moved on its own. */
  standBy: () => void;
  /** Back on one clock, where `place` says, with whatever moves there are by then. */
  resume: (place: (timeline: Timeline) => number, play: boolean) => void;
};

type Start = { place: (timeline: Timeline) => number; rate: number; play: boolean };

/** Both videos at once, on one clock. */
export function useSyncedPlayers(
  sources: Record<Side, string>,
  stated: SideTimes,
  moves: readonly LinedUpMove[],
  opening: Opening,
  clips?: Record<Side, ComparedVideo>,
): SyncedPlayers {
  const a = useVideoPlayer(sources.a, (made) => preparePlayer(made, sources.a, clips?.a));
  const b = useVideoPlayer(sources.b, (made) => preparePlayer(made, sources.b, clips?.b));
  const players = useMemo(() => ({ a, b }), [a, b]);

  const ghost = useSharedValue<GhostPlacement>(GHOST_AT_REST);
  const placements = useRef<{ moves: readonly LinedUpMove[]; dots: readonly number[] }>({ moves: [], dots: [] });
  const moveGhost = useCallback(
    (now: number, steady: boolean) => {
      const placement = ghostAt(placements.current.moves, placements.current.dots, now);
      ghost.value = steady ? withTiming(placement, GLIDE) : placement;
    },
    [ghost],
  );
  const { measured, ...playback } = useDeck(players, opening, moveGhost);
  const { deck, ready } = playback;

  const { a: secondsA, b: secondsB } = { ...stated, ...measured };
  const seconds = useMemo(() => ({ a: secondsA, b: secondsB }), [secondsA, secondsB]);
  const usable = useMemo(() => usableMoves({ seconds, moves }), [seconds, moves]);
  // Loading a new timeline stops the videos, and flipping one only changes where the ghost goes.
  const moments = usable.map(({ at }) => `${at.a} ${at.b}`).join();
  const timeline = useMemo(() => buildTimeline({ seconds, moves: usable }), [seconds, moments]); // eslint-disable-line react-hooks/exhaustive-deps

  const [aside, setAside] = useState(false);
  const next = useRef<Start>({ place: () => opening.at, rate: opening.rate, play: false });
  useEffect(() => {
    placements.current = { moves: usable, dots: timeline.dots };
    if (!aside) {
      moveGhost(deck.playhead, false);
    }
  }, [usable, timeline, aside, deck, moveGhost]);
  useEffect(() => {
    if (!ready || aside) {
      return;
    }
    const { place, rate, play } = next.current;
    deck.load(timeline, { at: place(timeline), rate });
    if (play) {
      next.current.play = false;
      deck.playOn();
    }
  }, [ready, aside, deck, timeline]);
  const standBy = useCallback(() => {
    deck.standBy();
    next.current.rate = deck.rate;
    setAside(true);
  }, [deck]);
  const resume = useCallback((place: (timeline: Timeline) => number, play: boolean) => {
    next.current = { ...next.current, place, play };
    setAside(false);
  }, []);

  return { ...playback, players, timeline, ghost, moves: usable, seconds, standBy, resume };
}
