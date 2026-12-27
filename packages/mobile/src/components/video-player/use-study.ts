import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { hapticLight } from '../../lib/haptics';
import type { Playback } from '../video-compare/use-deck';

/** How the video was before a finger went down on it, and what that finger does. */
export type UnderFinger = { does: 'hold' | 'drag'; rate: number; ran: boolean };

/**
 * Everything they do to look closely: a speed, a hold, a frame, a drag. `isStudying` is when nothing should
 * stand in front of the footage: slower than 1×, and after a frame step or a drag until it plays on. `touch` is the
 * hold or the drag that is going on.
 *
 * All of it goes through the deck. It never gives a paused player its new speed, because on iPhone that
 * would start it.
 */
export function useStudy(
  { deck, view }: Pick<Playback, 'deck' | 'view'>,
  /** Whoever makes the next player reads this too: a hold or a drag is nothing to go on with. */
  finger: RefObject<UnderFinger | null>,
  /** What a hold plays at: the slow speed they picked last, on any video. */
  lastSlow: RefObject<number>,
) {
  const { phase, rate } = view;
  // A page starts without a finger on it. Only a story has one there already.
  const [touch, setTouch] = useState<UnderFinger['does'] | null>(() => finger.current?.does ?? null);
  const [hasMoved, setMoved] = useState(touch === 'drag');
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
      setTouch(does);
      return under;
    },
    [deck, finger],
  );
  const lift = useCallback(
    (does: UnderFinger['does']) => {
      const was = finger.current;
      if (was && was.does !== does) {
        return null;
      }
      // Also when somebody else has already taken it back, as for a page that went out of sight.
      finger.current = null;
      setTouch(null);
      return was;
    },
    [finger],
  );
  // Another player has already started from there, and the old touch has nothing to do with it.
  useEffect(
    () => () => {
      finger.current = null;
      setTouch(null);
    },
    [deck, finger],
  );

  /** Takes over from a finger that was holding, slow motion and all. */
  const grab = useCallback(() => {
    hapticLight();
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

  const setRate = useCallback(
    (next: number) => {
      if (next < 1) {
        lastSlow.current = next;
      }
      deck.setRate(next);
    },
    [deck, lastSlow],
  );

  /** Nothing while another finger drags, or the two would fight over the video. */
  const hold = useCallback(() => {
    if (finger.current?.does === 'drag') {
      return;
    }
    press('hold');
    deck.setRate(lastSlow.current);
    deck.playOn();
  }, [finger, press, deck, lastSlow]);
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

  return { isStudying: rate < 1 || hasMoved, touch, grab, release, cutOff, nudge, setRate, hold, letGo };
}
