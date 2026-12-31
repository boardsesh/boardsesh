import { useCallback, useEffect, useRef } from 'react';

/**
 * How long a page is up before its bottom button does anything. The buttons of this flow all sit in the same spot, so
 * the second half of a double tap would land on the next page. A double tap takes at most half a second on either
 * phone, also at the slowest setting. Nobody has read a page by then, so a tap that was meant is not held up.
 */
export const PRESS_GUARD_MS = 600;

/**
 * Wraps the press of a bottom button. `page` is what it says yes to: with another one the wait starts over. A timer
 * instead of the clock, so that taps that queued up while the app was busy don't count as late ones.
 */
export function usePressGuard(page: string) {
  const openPage = useRef<string | null>(null);
  useEffect(() => {
    openPage.current = null;
    const timer = setTimeout(() => {
      openPage.current = page;
    }, PRESS_GUARD_MS);
    return () => clearTimeout(timer);
  }, [page]);
  return useCallback(
    (press: () => void) => {
      if (openPage.current === page) {
        press();
      }
    },
    [page],
  );
}
