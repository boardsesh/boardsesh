import { useCallback, useEffect, useRef, useState } from 'react';
import type { Playback } from '../video-compare/use-deck';
import { useGrab } from '../video-compare/use-grab';

/** What a hold plays at until they have picked a slow speed of their own. */
const FIRST_SLOW = 0.5;

/**
 * Everything they do to look closely: a speed, a hold, a frame, a drag. `isStudying` is when nothing should
 * stand in front of the footage: slower than 1×, and after a frame step or a drag until it plays on.
 *
 * All of it goes through the deck. It never gives a paused player its new speed, because on iPhone that
 * would start it.
 */
export function useStudy({ deck, view }: Pick<Playback, 'deck' | 'view'>) {
  const { phase, rate } = view;
  const [hasMoved, setMoved] = useState(false);
  useEffect(() => {
    if (phase === 'running') {
      setMoved(false);
    }
  }, [phase]);

  const { grab: stop, release } = useGrab(deck, phase);
  const grab = useCallback(() => {
    stop();
    setMoved(true);
  }, [stop]);
  const nudge = useCallback(
    (seconds: number) => {
      deck.nudge(seconds);
      setMoved(true);
    },
    [deck],
  );

  const lastSlow = useRef(rate < 1 ? rate : FIRST_SLOW);
  const setRate = useCallback(
    (next: number) => {
      if (next < 1) {
        lastSlow.current = next;
      }
      deck.setRate(next);
    },
    [deck],
  );

  const latestPhase = useRef(phase);
  latestPhase.current = phase;
  /** How it was before the finger went down. */
  const before = useRef<{ rate: number; ran: boolean } | null>(null);
  const hold = useCallback(() => {
    before.current ??= { rate: deck.rate, ran: latestPhase.current !== 'paused' };
    deck.setRate(lastSlow.current);
    deck.playOn();
  }, [deck]);
  /** Also called for a finger that never held, and then it does nothing. */
  const letGo = useCallback(() => {
    const was = before.current;
    before.current = null;
    if (!was) {
      return;
    }
    if (!was.ran) {
      deck.pause();
    }
    deck.setRate(was.rate);
  }, [deck]);

  return { isStudying: rate < 1 || hasMoved, grab, release, nudge, setRate, hold, letGo };
}
