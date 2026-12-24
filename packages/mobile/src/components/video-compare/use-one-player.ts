import { useCallback, useEffect, useMemo } from 'react';
import { useVideoPlayer, type VideoPlayer } from 'expo-video';
import {
  buildTimeline,
  matchingTime,
  usableMoves,
  type LinedUpMove,
  type Side,
  type SideTimes,
  type Timeline,
} from '@boardsesh/video-compare';
import type { Opening } from './compare-deck';
import { preparePlayer, useDeck, type Playback } from './use-deck';

/** One video on its own clock, with its lined-up moves still marked. */
function timelineAlone(side: Side, seconds: SideTimes, moves: readonly LinedUpMove[]): Timeline {
  const alone = { a: 0, b: 0, [side]: seconds[side] };
  return { ...buildTimeline({ seconds: alone, moves: [] }), dots: moves.map(({ at }) => at[side]) };
}

export type OnePlayer = Playback & {
  player: VideoPlayer;
  /** Stops here, and tells where the other video shows the same point of the climb. */
  leave: () => Opening;
};

/** One video at a time. `source`, `side` and `opening` belong to this mount: the next climber gets a player of their own. */
export function useOnePlayer(
  side: Side,
  source: string,
  stated: SideTimes,
  moves: readonly LinedUpMove[],
  opening: Opening,
): OnePlayer {
  const player = useVideoPlayer(source, preparePlayer);
  const players = useMemo(() => ({ [side]: player }), [side, player]);
  const { measured, ...playback } = useDeck(players, opening);
  const { deck, ready } = playback;

  const { a: secondsA, b: secondsB } = { ...stated, ...measured };
  const { together, timeline } = useMemo(() => {
    const seconds = { a: secondsA, b: secondsB };
    const usable = usableMoves({ seconds, moves });
    return { together: buildTimeline({ seconds, moves: usable }), timeline: timelineAlone(side, seconds, usable) };
  }, [side, secondsA, secondsB, moves]);
  useEffect(() => {
    if (ready) {
      deck.load(timeline, opening);
    }
  }, [ready, deck, timeline, opening]);

  const leave = useCallback(() => {
    deck.pause();
    return { at: matchingTime(together, side, deck.playhead), rate: deck.rate };
  }, [deck, together, side]);
  return { ...playback, player, timeline, leave };
}
