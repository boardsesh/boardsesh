import { fileTime } from './player-trim';
import { useCallback, useRef, useState } from 'react';
import type { VideoPlayer } from 'expo-video';
import { buildAround, SIDES, type Side, type SideTimes } from '@boardsesh/video-compare';
import type { CompareDeck } from './compare-deck';

const FIRST_SPEED = 0.5;
/** Seconds of video on either side of the match. More at a higher speed, or it would be over in a moment. */
const around = (speed: number) => Math.max(1, speed * 2);

type Previewed = { deck: CompareDeck; players: Record<Side, VideoPlayer>; seconds: SideTimes };

/** Plays both videos through a match over and over, then puts them back on the same frames. */
export function useMatchPreview({ deck, players, seconds }: Previewed) {
  const [isPlaying, setPlaying] = useState(false);
  const [speed, setShownSpeed] = useState(FIRST_SPEED);
  const from = useRef<SideTimes | null>(null);
  const stop = useCallback(() => {
    const at = from.current;
    if (!at) {
      return;
    }
    from.current = null;
    deck.endPreview();
    SIDES.forEach((side) => {
      players[side].currentTime = fileTime(players[side], at[side]);
    });
    setPlaying(false);
  }, [deck, players]);
  const playAt = useCallback(
    (match: SideTimes, rate: number) => {
      from.current = match;
      setPlaying(true);
      deck.preview(buildAround(seconds, match, around(rate)), rate, stop);
    },
    [deck, seconds, stop],
  );
  const play = useCallback((match: SideTimes) => playAt(match, speed), [playAt, speed]);
  /** While it plays, it starts over: another speed goes through another stretch. */
  const setSpeed = useCallback(
    (rate: number) => {
      setShownSpeed(rate);
      if (from.current) {
        playAt(from.current, rate);
      }
    },
    [playAt],
  );
  return { isPlaying, play, stop, speed, setSpeed };
}
