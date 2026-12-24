import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { useOnceShown } from '../../hooks/use-once-shown';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo, TakenDown } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { appealClimbVideo } from '../../lib/video-post/climb-video-report-requests';

/** `closed`: it is up again, or we already looked a second time. */
export type AppealTrouble = 'closed' | 'failed';

/** "See why" about one of the climber's own videos, and asking us to look at it again. */
export function useTakenDown({ id, stage, isMine }: ShownVideo, generation: number, whyFirst: boolean) {
  const client = useQueryClient();
  const isDown = isMine && stage.kind === 'taken-down';
  // `true` while the sheet is there, also on its way out.
  const { data: isMounted, visible, open: show, close, clearIfClosed } = useDeferredSheetData<true>();
  const [isAsking, setAsking] = useState(false);
  const [trouble, setTrouble] = useState<AppealTrouble | null>(null);
  const [hasAsked, setHasAsked] = useState(false);
  const next = useRef<(() => void) | null>(null);

  const open = useCallback(() => {
    next.current = null;
    setTrouble(null);
    show(true);
  }, [show]);
  useOnceShown(whyFirst && isDown, open);
  /** For what needs the whole page: it starts once the sheet is gone. */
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
  const ask = useCallback(
    async (note: string | null): Promise<boolean> => {
      if (!isAuthCredentialGenerationCurrent(generation)) {
        return false;
      }
      setTrouble(null);
      setAsking(true);
      try {
        await appealClimbVideo(id, note);
        setHasAsked(true);
        return true;
      } catch (error) {
        const isClosed = hasGraphqlErrorCode(error, 'CLIMB_VIDEO_APPEAL_CLOSED');
        if (!isClosed) {
          reportHandledError(error, { tags: { source: 'climb-video', op: 'appeal' } });
        }
        setTrouble(isClosed ? 'closed' : 'failed');
        return false;
      } finally {
        setAsking(false);
        // How it stands now comes with the list, whatever the answer was.
        refreshVideoLists(client);
      }
    },
    [id, generation, client],
  );

  const now = (): TakenDown | null => {
    if (!isDown) {
      return null;
    }
    const { because, until, appeal } = stage;
    // The list can take a moment to say that we are looking again.
    return hasAsked && appeal === 'AVAILABLE'
      ? { because, until: null, appeal: 'WAITING' }
      : { because, until, appeal };
  };
  return {
    takenDown: isMounted === null ? null : now(),
    isOpen: visible,
    isAsking,
    trouble,
    open,
    close,
    leaveFor,
    onFullyDismissed,
    ask,
  };
}
