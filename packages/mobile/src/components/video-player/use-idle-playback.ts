import { useLayoutEffect, useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import { buildTimeline } from '@boardsesh/video-compare';
import { CompareDeck, FROM_THE_START, viewAt, type Opening } from '../video-compare/compare-deck';
import type { Playback } from '../video-compare/use-deck';

const NOBODY = { onClock: () => {}, onView: () => {} };

/** The controls while there is no video for them yet. They stand where the video will go on, so nothing jumps. */
export function useIdlePlayback(seconds: number, opening: Opening = FROM_THE_START): Playback {
  const playhead = useSharedValue(opening.at);
  useLayoutEffect(() => {
    playhead.value = opening.at;
  }, [playhead, opening]);
  return useMemo(
    () => ({
      deck: new CompareDeck({}, NOBODY, opening),
      timeline: buildTimeline({ seconds: { a: seconds, b: 0 }, moves: [] }),
      view: viewAt(opening),
      ready: false,
      failed: false,
      lost: null,
      playhead,
    }),
    [seconds, opening, playhead],
  );
}
