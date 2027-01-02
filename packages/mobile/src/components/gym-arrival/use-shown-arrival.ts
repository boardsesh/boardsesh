import { useEffect, useState } from 'react';
import { arrivalBoardIds, type Arrival } from '../../lib/gym-arrival/arrival-store';
import { useHeldByTouch } from '../home/home-touch';

/** How often a list that was not at its top is asked again. It tells nobody when it gets there. */
const LOOK_AGAIN_MS = 500;
const ALWAYS = () => true;

const isSameCard = (first: Arrival | null, second: Arrival | null): boolean =>
  first === second ||
  (first !== null &&
    second !== null &&
    first.place.gymUuid === second.place.gymUuid &&
    arrivalBoardIds(first) === arrivalBoardIds(second));

/**
 * The finding whose card is on screen. The card pushes down what is under it, and
 * it comes seconds after the app opened, so it comes and goes only with no finger
 * on the screen, and in a list only while that rests at its top (`mayMove`).
 * `takeDown` is for the card's own buttons, which have nothing to wait for.
 */
export function useShownArrival(
  due: Arrival | null,
  mayMove: () => boolean = ALWAYS,
): { arrival: Arrival | null; takeDown: () => void } {
  const [shown, setShown] = useState<Arrival | null>(null);
  const isWaiting = !isSameCard(shown, due);
  const isHeld = useHeldByTouch(isWaiting);
  useEffect(() => {
    if (!isWaiting || isHeld) {
      return;
    }
    if (mayMove()) {
      setShown(due);
      return;
    }
    const timer = setInterval(() => {
      if (mayMove()) {
        setShown(due);
      }
    }, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [isWaiting, isHeld, due, mayMove]);
  return { arrival: isWaiting ? shown : due, takeDown: () => setShown(null) };
}
