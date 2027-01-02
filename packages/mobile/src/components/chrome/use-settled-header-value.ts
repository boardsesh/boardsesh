import { useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';

// The covered tab screen gets no transitionEnd of its own for the player's
// dismiss animation, so the player's dismiss ceiling is the signal.
export const HEADER_SETTLE_MS = PLAYER_DISMISS_CEILING_MS;

/** The value from before `isHeld`, for as long as it is. */
export function useHeldHeaderValue<T>(value: T, isHeld: boolean): T {
  const [held, setHeld] = useState(value);
  useEffect(() => {
    if (!isHeld) {
      setHeld(value);
    }
  }, [isHeld, value]);
  return isHeld ? held : value;
}

/**
 * Hold a value that drives native header options while the screen is covered, and
 * for `HEADER_SETTLE_MS` after it is uncovered.
 *
 * Swapping `headerLargeTitle` or the title view while a modal is animating over or
 * off the screen can wedge UIKit's navigation bar (#6619). A board-presence event
 * can land at any moment, so the screen keeps showing the last value it had while
 * focused, and takes the newest one once the dismiss animation has settled.
 *
 * A sheet leaves its screen focused. What opens one holds the value itself, with
 * `useHeldHeaderValue`.
 */
export function useSettledHeaderValue<T>(value: T): T {
  const isFocused = useIsFocused();
  // True only once the screen has stayed focused past the settle window. Starts
  // true for a screen that mounts focused: nothing is animating over it yet.
  const [settled, setSettled] = useState(isFocused);

  useEffect(() => {
    if (!isFocused) {
      setSettled(false);
      return undefined;
    }
    if (settled) {
      return undefined;
    }
    const timer = setTimeout(() => setSettled(true), HEADER_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [isFocused, settled]);

  return useHeldHeaderValue(value, !(isFocused && settled));
}
