import { useCallback, useEffect, useRef, useState } from 'react';
import type { UnderFinger } from './use-study';

/** A second tap can still come for this long, and then the pause or the start was half of a like. */
export const REST_MS = 350;
/** Opened by the button with the speed on it, the row goes this long after they last touched it. */
export const FOLD_MS = 3000;

type StudyRowOptions = {
  isActive: boolean;
  isPaused: boolean;
  rate: number;
  touch: UnderFinger['does'] | null;
  /** They want all speeds there at all times (Settings › Videos). */
  hasAllSpeeds: boolean;
  isScreenReaderOn: boolean;
};

/**
 * What stands at the bottom: one button with the speed on it, or the study row. The row is there while the video is
 * paused or slow, and for a moment after a tap on the button. A page that is not in front never has one.
 */
export function useStudyRow({
  isActive,
  isPaused: isStill,
  rate,
  touch,
  hasAllSpeeds,
  isScreenReaderOn,
}: StudyRowOptions) {
  // The player also pauses a page that went out of sight, which is not what they did.
  const isPaused = isStill && isActive;
  const [hasRested, setRested] = useState(isPaused);
  useEffect(() => {
    // A hold or a drag ends where it began, so what was there before it is there after it.
    if (touch !== null || hasRested === isPaused) {
      return;
    }
    const timer = setTimeout(() => setRested(isPaused), REST_MS);
    return () => clearTimeout(timer);
  }, [isPaused, hasRested, touch]);
  /** Paused, but for the two halves of a double tap: that leaves the row where it was, there or away. */
  const isResting = isActive && hasRested;

  /** Counts the touches, so that each of them starts the wait again. 0 is closed. */
  const [touches, setTouches] = useState(0);
  const isOpened = touches > 0;
  useEffect(() => {
    if (!isOpened) {
      return;
    }
    if (!isActive) {
      setTouches(0);
      return;
    }
    const timer = setTimeout(() => setTouches(0), FOLD_MS);
    return () => clearTimeout(timer);
  }, [isOpened, touches, isActive]);
  /** For the button, and for a speed: the row doesn't go from under the thumb that just picked 1×. */
  const open = useCallback(() => setTouches((count) => count + 1), []);
  /** For the other buttons in the row, which don't open it. */
  const keepOpen = useCallback(() => setTouches((count) => (count > 0 ? count + 1 : 0)), []);
  const fold = useCallback(() => setTouches(0), []);

  const hasTools = isActive && (isScreenReaderOn || isOpened || isResting || rate < 1);
  const now = { hasTools, hasSpeeds: hasTools || hasAllSpeeds };
  // Under a finger all of it fades, and must not turn into something else while it does.
  const before = useRef(now);
  if (touch === null || !isActive) {
    before.current = now;
  }
  return { ...before.current, isResting, open, keepOpen, fold };
}
