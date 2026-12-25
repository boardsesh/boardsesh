import { useCallback, useEffect, useMemo } from 'react';
import { useVideoPlayer, type VideoPlayer, type VideoSource } from 'expo-video';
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
import { preparePlayer, useDeck, type OnClock, type Playback } from './use-deck';

/** The seconds of a file that are kept, when the rest of it is not for watching. */
export type KeptPart = { start: number; end: number };

/** One video on its own clock, with its lined-up moves still marked. The clock starts where the kept part does. */
function timelineAlone(side: Side, seconds: SideTimes, moves: readonly LinedUpMove[], kept: KeptPart | null): Timeline {
  const whole = seconds[side];
  const start = kept ? Math.min(kept.start, whole) : 0;
  const end = kept ? Math.min(kept.end, whole) : whole;
  const { total, legs } = buildTimeline({ seconds: { a: 0, b: 0, [side]: end - start }, moves: [] });
  const inFile = (times: SideTimes) => ({ ...times, [side]: times[side] + start });
  return {
    total,
    legs: legs.map((leg) => ({ ...leg, from: inFile(leg.from), to: inFile(leg.to) })),
    dots: moves.map(({ at }) => at[side]),
  };
}

export type OnePlayer = Playback & {
  player: VideoPlayer;
  /** Stops here, and tells where the other video shows the same point of the climb. */
  leave: () => Opening;
};

/**
 * One video at a time. `source`, `side`, `opening`, `kept`, `onClock` and `setUp` belong to this mount: the next
 * climber gets a player of their own.
 */
export function useOnePlayer(
  side: Side,
  source: VideoSource,
  stated: SideTimes,
  moves: readonly LinedUpMove[],
  opening: Opening,
  kept: KeptPart | null = null,
  onClock?: OnClock,
  setUp?: (player: VideoPlayer) => void,
): OnePlayer {
  const player = useVideoPlayer(source, (made) => {
    preparePlayer(made, source);
    setUp?.(made);
  });
  const players = useMemo(() => ({ [side]: player }), [side, player]);
  const { measured, ...playback } = useDeck(players, opening, onClock);
  const { deck, ready } = playback;

  const { a: secondsA, b: secondsB } = { ...stated, ...measured };
  const { together, timeline } = useMemo(() => {
    const seconds = { a: secondsA, b: secondsB };
    const usable = usableMoves({ seconds, moves });
    return {
      together: buildTimeline({ seconds, moves: usable }),
      timeline: timelineAlone(side, seconds, usable, kept),
    };
  }, [side, secondsA, secondsB, moves, kept]);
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
