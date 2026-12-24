import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { preparePlayer, useDeck, type Playback } from './use-deck';

/** One video on its own clock, with its lined-up moves still marked. */
function timelineAlone(side: Side, seconds: SideTimes, moves: readonly LinedUpMove[]): Timeline {
  const alone = { a: 0, b: 0, [side]: seconds[side] };
  return { ...buildTimeline({ seconds: alone, moves: [] }), dots: moves.map(({ at }) => at[side]) };
}

export type OnePlayer = Playback & { player: VideoPlayer; side: Side; show: (side: Side) => void };

/** One video at a time. Switching to the other climber opens at the same point of the climb. */
export function useOnePlayer(
  sources: Record<Side, string>,
  stated: SideTimes,
  moves: readonly LinedUpMove[],
): OnePlayer {
  const [side, setSide] = useState<Side>('a');
  const player = useVideoPlayer(sources[side], preparePlayer);
  const players = useMemo(() => ({ [side]: player }), [side, player]);
  const { deck, view, ready, failed, measured, playhead } = useDeck(players);

  const { a: secondsA, b: secondsB } = { ...stated, ...measured };
  const { together, timeline } = useMemo(() => {
    const seconds = { a: secondsA, b: secondsB };
    const usable = usableMoves({ seconds, moves });
    return { together: buildTimeline({ seconds, moves: usable }), timeline: timelineAlone(side, seconds, usable) };
  }, [side, secondsA, secondsB, moves]);
  const opening = useRef({ at: 0, rate: 1 });
  useEffect(() => {
    if (ready) {
      deck.load(timeline, opening.current);
    }
  }, [ready, deck, timeline]);

  const show = useCallback(
    (next: Side) => {
      if (next !== side) {
        deck.pause();
        opening.current = { at: matchingTime(together, side, deck.playhead), rate: view.rate };
        setSide(next);
      }
    },
    [side, deck, together, view.rate],
  );

  return { player, side, show, deck, timeline, view, ready, failed, playhead };
}
