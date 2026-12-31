import { lazy, Suspense, useCallback, type ReactNode } from 'react';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import type { PostingClimb } from '../../lib/video-post/use-video-posts';

const PostingSheet = lazy(() => import('./PostingSheet'));

/** The posting list, optionally limited to one climb. Render `sheet` where the list opens. */
export function usePostingSheet(project: PostingClimb | null = null): {
  open: () => void;
  isOpen: boolean;
  sheet: ReactNode;
} {
  const { data, visible, open: show, close, clearIfClosed } = useDeferredSheetData<true>();
  const open = useCallback(() => show(true), [show]);
  return {
    open,
    isOpen: data !== null,
    sheet: data ? (
      <Suspense fallback={null}>
        <PostingSheet project={project} visible={visible} onClose={close} onFullyDismissed={clearIfClosed} />
      </Suspense>
    ) : null,
  };
}
