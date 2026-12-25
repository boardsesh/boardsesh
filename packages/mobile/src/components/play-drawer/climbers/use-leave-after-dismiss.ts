import { useCallback, useRef } from 'react';

/**
 * Leaving a sheet for a screen. A route pushed while the sheet is still up lands
 * under it, so the tap only closes the sheet and the push waits until it has
 * finished sliding away. Closing it by hand forgets nothing: there is nothing
 * waiting then.
 */
export function useLeaveAfterDismiss(close: () => void): {
  leave: (action: () => void) => void;
  onFullyDismissed: () => void;
} {
  const waitingRef = useRef<(() => void) | null>(null);
  const leave = useCallback(
    (action: () => void) => {
      waitingRef.current = action;
      close();
    },
    [close],
  );
  const onFullyDismissed = useCallback(() => {
    const action = waitingRef.current;
    waitingRef.current = null;
    action?.();
  }, []);
  return { leave, onFullyDismissed };
}
