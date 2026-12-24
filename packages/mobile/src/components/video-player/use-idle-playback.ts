import { useMemo } from 'react';
import { buildTimeline } from '@boardsesh/video-compare';
import { FROM_THE_START, type Opening } from '../video-compare/compare-deck';
import { useDeck, type DeckPlayers, type Playback } from '../video-compare/use-deck';

const NO_PLAYERS: DeckPlayers = {};

/** The controls while there is no video for them yet. They stand where the video will go on, so nothing jumps. */
export function useIdlePlayback(seconds: number, opening: Opening = FROM_THE_START): Playback {
  const { measured: _measured, ...playback } = useDeck(NO_PLAYERS, opening);
  const timeline = useMemo(() => buildTimeline({ seconds: { a: seconds, b: 0 }, moves: [] }), [seconds]);
  return { ...playback, timeline, ready: false };
}
