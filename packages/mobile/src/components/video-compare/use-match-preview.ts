import { useCallback, useRef, useState } from 'react';
import type { VideoPlayer } from 'expo-video';
import { buildAround, SIDES, type Side, type SideTimes } from '@boardsesh/video-compare';
import type { CompareDeck } from './compare-deck';

/** Seconds to play on either side of the match. */
const AROUND = 1;
const SPEED = 0.5;

type Previewed = { deck: CompareDeck; players: Record<Side, VideoPlayer>; seconds: SideTimes };

/** Plays both videos through a match over and over, then puts them back on the same frames. */
export function useMatchPreview({ deck, players, seconds }: Previewed) {
  const [isPlaying, setPlaying] = useState(false);
  const from = useRef<SideTimes | null>(null);
  const stop = useCallback(() => {
    const at = from.current;
    if (!at) {
      return;
    }
    from.current = null;
    deck.endPreview();
    SIDES.forEach((side) => {
      players[side].currentTime = at[side];
    });
    setPlaying(false);
  }, [deck, players]);
  const play = useCallback(
    (match: SideTimes) => {
      from.current = match;
      setPlaying(true);
      deck.preview(buildAround(seconds, match, AROUND), SPEED, stop);
    },
    [deck, seconds, stop],
  );
  return { isPlaying, play, stop };
}
