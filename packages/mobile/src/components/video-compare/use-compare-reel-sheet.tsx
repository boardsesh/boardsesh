import { lazy, Suspense, useCallback, useRef } from 'react';
import { compareReelStarted, type CompareReelStartedProps } from '@boardsesh/analytics';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { track } from '../../lib/analytics';
import type { Comparison } from '../../lib/video-compare/comparison';
import { trackOpened } from './track-opened';
import type { KeptPair, ReelToCompare } from './use-reel-pair';

const CompareReelSheet = lazy(() => import('./CompareReelSheet'));

/** The "Compare with this reel" sheet. `sheet` has to be rendered by whoever calls this. */
export function useCompareReelSheet(
  owner: string | undefined,
  surface: CompareReelStartedProps['surface'],
  onReady: (id: string, lineUp: boolean) => void,
) {
  const { data: reel, visible, open: show, close, clearIfClosed } = useDeferredSheetData<ReelToCompare>();
  const next = useRef<Comparison | null>(null);
  const open = useCallback(
    (wanted: ReelToCompare) => {
      next.current = null;
      const { name, properties } = compareReelStarted({ surface });
      track(name, properties);
      show(wanted);
    },
    [surface, show],
  );
  const onKept = useCallback(
    ({ comparison, restored }: KeptPair) => {
      trackOpened(surface, restored ? 'restored' : 'new', comparison);
      next.current = comparison;
      close();
    },
    [surface, close],
  );
  // Only once the sheet is gone: iOS drops a screen that is opened over a sheet on its way out.
  const onFullyDismissed = useCallback(() => {
    clearIfClosed();
    const comparison = next.current;
    next.current = null;
    if (comparison) {
      onReady(comparison.id, comparison.moves.length === 0);
    }
  }, [clearIfClosed, onReady]);
  const sheet =
    reel && owner ? (
      <Suspense fallback={null}>
        <CompareReelSheet
          reel={reel}
          owner={owner}
          visible={visible}
          onClose={close}
          onKept={onKept}
          onFullyDismissed={onFullyDismissed}
        />
      </Suspense>
    ) : null;
  return { open, sheet, isOpen: reel !== null };
}
