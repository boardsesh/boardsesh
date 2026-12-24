import { lazy, Suspense, useCallback, useState } from 'react';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { hapticSuccess } from '../../lib/haptics';
import type { BetaLinkTarget } from '../beta-link/use-beta-link-form';

const ReelLinkSheet = lazy(() => import('./ReelLinkSheet'));

/** The "Add a reel link" sheet. `sheet` has to be rendered by whoever calls this. */
export function useReelLinkSheet() {
  const { data: target, visible, open, close, clearIfClosed } = useDeferredSheetData<BetaLinkTarget>();
  const [isAdded, setAdded] = useState(false);
  const added = useCallback(() => {
    hapticSuccess();
    setAdded(true);
    close();
  }, [close]);
  const sheet = target ? (
    <Suspense fallback={null}>
      <ReelLinkSheet
        target={target}
        visible={visible}
        onClose={close}
        onAdded={added}
        onFullyDismissed={clearIfClosed}
      />
    </Suspense>
  ) : null;
  return { open, sheet, isOpen: target !== null, isAdded };
}
