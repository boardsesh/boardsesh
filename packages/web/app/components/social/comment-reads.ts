import { useCallback, useMemo, useRef } from 'react';

export const PAGE_SIZE = 20;
/** The most the server gives in one read (`CommentsInputSchema`). */
const MAX_PAGE_SIZE = 100;

/**
 * How many comments to ask for when the thread is read again: the ones on the page,
 * and one more. A new comment on top must not push off the last one, with the reply
 * somebody is writing under it.
 */
export function refreshSize(shownCount: number): number {
  return Math.min(Math.max(PAGE_SIZE, shownCount + 1), MAX_PAGE_SIZE);
}

/**
 * Two reads of one thread can be under way at once, and the older one can answer last.
 * Call `begin` before a read, and what it gives you when the answer is there. False
 * means the page shows something newer already, so drop the answer.
 *
 * An answer counts when it is newer than what is shown, not only when it is the last
 * one asked for. A busy thread would never change otherwise.
 */
export function useReadOrder() {
  const startedRef = useRef(0);
  const shownRef = useRef(0);

  const begin = useCallback(() => {
    startedRef.current += 1;
    const read = startedRef.current;
    return () => {
      if (read < shownRef.current) {
        return false;
      }
      shownRef.current = read;
      return true;
    };
  }, []);

  /** Something newer than every read under way is on the page now, such as the climber's own reply. */
  const outdateRunning = useCallback(() => {
    startedRef.current += 1;
    shownRef.current = startedRef.current;
  }, []);

  return useMemo(() => ({ begin, outdateRunning }), [begin, outdateRunning]);
}
