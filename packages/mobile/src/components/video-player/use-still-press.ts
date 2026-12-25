import { useCallback, useLayoutEffect, useRef } from 'react';

const STILL_MS = 500;

/**
 * For buttons that move when a line comes or goes under them. A finger that was on its way to one of them would
 * land on the other, and these leave the video. So right after a move a press does nothing.
 */
export function useStillPress(lineUnder: string | null): (press: () => void) => () => void {
  const shown = useRef(lineUnder);
  const movedAt = useRef(0);
  useLayoutEffect(() => {
    if (shown.current !== lineUnder) {
      shown.current = lineUnder;
      movedAt.current = Date.now();
    }
  }, [lineUnder]);
  return useCallback(
    (press) => () => {
      if (Date.now() - movedAt.current >= STILL_MS) {
        press();
      }
    },
    [],
  );
}
