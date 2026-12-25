import { useCallback, useRef } from 'react';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';

/** A sheet over the player, for things that can need the whole page after it: they start once it is gone. */
export function useLeavingSheet<Shown>() {
  const { data, visible, open: show, close, clearIfClosed } = useDeferredSheetData<Shown>();
  const next = useRef<(() => void) | null>(null);
  const open = useCallback(
    (shown: Shown) => {
      next.current = null;
      show(shown);
    },
    [show],
  );
  const leaveFor = useCallback(
    (then: () => void) => {
      next.current = then;
      close();
    },
    [close],
  );
  const onFullyDismissed = useCallback(() => {
    clearIfClosed();
    const then = next.current;
    next.current = null;
    then?.();
  }, [clearIfClosed]);
  return { data, visible, open, close, leaveFor, onFullyDismissed };
}
