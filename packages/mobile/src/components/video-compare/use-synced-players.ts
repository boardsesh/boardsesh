import { useCallback, useEffect, useMemo, useRef } from 'react';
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
} from '@boardsesh/video-compare';
import type { Opening } from './compare-deck';
import { GLIDE, preparePlayer, useDeck, type Playback } from './use-deck';

export type SyncedPlayers = Playback & {
  players: Record<Side, VideoPlayer>;
  ghost: SharedValue<GhostPlacement>;
};

/** Both videos at once, on one clock. */
export function useSyncedPlayers(
  sources: Record<Side, string>,
  stated: SideTimes,
  moves: readonly LinedUpMove[],
  opening: Opening,
): SyncedPlayers {
  const a = useVideoPlayer(sources.a, preparePlayer);
  const b = useVideoPlayer(sources.b, preparePlayer);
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
  const { measured, ...playback } = useDeck(players, moveGhost);
  const { deck, ready } = playback;

  const { a: secondsA, b: secondsB } = { ...stated, ...measured };
  const { usable, timeline } = useMemo(() => {
    const seconds = { a: secondsA, b: secondsB };
    const kept = usableMoves({ seconds, moves });
    return { usable: kept, timeline: buildTimeline({ seconds, moves: kept }) };
  }, [secondsA, secondsB, moves]);
  useEffect(() => {
    placements.current = { moves: usable, dots: timeline.dots };
    if (ready) {
      deck.load(timeline, opening);
    }
  }, [ready, deck, usable, timeline, opening]);

  return { ...playback, players, timeline, ghost };
}
