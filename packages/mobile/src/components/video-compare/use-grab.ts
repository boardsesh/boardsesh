import { useCallback, useRef } from 'react';
import type { CompareDeck, DeckView } from './compare-deck';

/** Dragging a scrubber holds playback, then carries on if it was playing. */
export function useGrab(deck: CompareDeck, phase: DeckView['phase']) {
  const wasPlaying = useRef(false);
  const latestPhase = useRef(phase);
  latestPhase.current = phase;
  const grab = useCallback(() => {
    wasPlaying.current = latestPhase.current === 'running';
    deck.pause();
  }, [deck]);
  const release = useCallback(() => {
    if (wasPlaying.current) {
      deck.playOn();
    }
  }, [deck]);
  return { grab, release };
}
