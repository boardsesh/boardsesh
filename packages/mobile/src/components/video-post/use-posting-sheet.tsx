import { lazy, Suspense, useCallback, type ReactNode } from 'react';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';

const PostingSheet = lazy(() => import('./PostingSheet'));

/** The list of everything they are posting. `sheet` has to be rendered by whoever calls this. */
export function usePostingSheet(): { open: () => void; isOpen: boolean; sheet: ReactNode } {
  const { data, visible, open: show, close, clearIfClosed } = useDeferredSheetData<true>();
  const open = useCallback(() => show(true), [show]);
  return {
    open,
    isOpen: data !== null,
    sheet: data ? (
      <Suspense fallback={null}>
        <PostingSheet visible={visible} onClose={close} onFullyDismissed={clearIfClosed} />
      </Suspense>
    ) : null,
  };
}
