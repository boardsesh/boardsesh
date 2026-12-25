import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Playback } from '../video-compare/use-deck';

/** How the video was before a finger went down on it, and what that finger does. */
export type UnderFinger = { does: 'hold' | 'drag'; rate: number; ran: boolean };

/** What a hold plays at until they have picked a slow speed of their own. */
const FIRST_SLOW = 0.5;

/**
 * Everything they do to look closely: a speed, a hold, a frame, a drag. `isStudying` is when nothing should
 * stand in front of the footage: slower than 1×, and after a frame step or a drag until it plays on.
 *
 * All of it goes through the deck. It never gives a paused player its new speed, because on iPhone that
 * would start it.
 */
export function useStudy(
  { deck, view }: Pick<Playback, 'deck' | 'view'>,
  /** Whoever makes the next player reads this too: a hold or a drag is nothing to go on with. */
  finger: RefObject<UnderFinger | null>,
) {
  const { phase, rate } = view;
  const [hasMoved, setMoved] = useState(false);
  useEffect(() => {
    if (phase === 'running') {
      setMoved(false);
    }
  }, [phase]);

  const latestPhase = useRef(phase);
  latestPhase.current = phase;
  /** With two fingers down, how it was before the first of them still counts. */
  const press = useCallback(
    (does: UnderFinger['does']): UnderFinger => {
      const under = { rate: deck.rate, ran: latestPhase.current !== 'paused', ...finger.current, does };
      finger.current = under;
      return under;
    },
    [deck, finger],
  );
  const lift = useCallback(
    (does: UnderFinger['does']) => {
      const was = finger.current;
      if (was?.does !== does) {
        return null;
      }
      finger.current = null;
      return was;
    },
    [finger],
  );
  // Another player has already started from there, and the old touch has nothing to do with it.
  useEffect(
    () => () => {
      finger.current = null;
    },
    [deck, finger],
  );

  /** Takes over from a finger that was holding, slow motion and all. */
  const grab = useCallback(() => {
    const { rate: before } = press('drag');
    deck.pause();
    deck.setRate(before);
    setMoved(true);
  }, [press, deck]);
  const release = useCallback(() => {
    if (lift('drag')?.ran) {
      deck.playOn();
    }
  }, [lift, deck]);
  /** The phone took the drag away, for a call or its own gesture. The video stays where it was left. */
  const cutOff = useCallback(() => void lift('drag'), [lift]);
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

  /** Nothing while another finger drags, or the two would fight over the video. */
  const hold = useCallback(() => {
    if (finger.current?.does === 'drag') {
      return;
    }
    press('hold');
    deck.setRate(lastSlow.current);
    deck.playOn();
  }, [finger, press, deck]);
  /** Also called for a finger that never held, and then it does nothing. */
  const letGo = useCallback(() => {
    const was = lift('hold');
    if (!was) {
      return;
    }
    if (!was.ran) {
      deck.pause();
    }
    deck.setRate(was.rate);
  }, [lift, deck]);

  return { isStudying: rate < 1 || hasMoved, grab, release, cutOff, nudge, setRate, hold, letGo };
}
