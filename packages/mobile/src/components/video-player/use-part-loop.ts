import { useCallback } from 'react';
import type { Playback } from '../video-compare/use-deck';

/**
 * Loop on a video with a part that matters. It goes to that part and stays on it, until it is tapped again or a
 * finger takes the line somewhere else. Without a part, both do what they do on every other video.
 */
export function usePartLoop(
  { deck, view: { loop } }: Pick<Playback, 'deck' | 'view'>,
  part: readonly [number, number] | null,
  take: () => void,
) {
  const toggleLoop = useCallback(() => {
    if (!part) {
      deck.toggleLoop();
      return;
    }
    deck.send({ type: 'loop', loop: loop ? null : part });
    if (!loop) {
      deck.seek(part[0]);
    }
  }, [deck, loop, part]);
  const grab = useCallback(() => {
    if (part && loop) {
      deck.send({ type: 'loop', loop: null });
    }
    take();
  }, [deck, loop, part, take]);
  return { toggleLoop, grab };
}
