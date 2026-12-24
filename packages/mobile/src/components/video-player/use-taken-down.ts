import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { useOnceShown } from '../../hooks/use-once-shown';
import { useTell } from '../../hooks/use-tell';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo, TakenDown } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { appealClimbVideo } from '../../lib/video-post/climb-video-report-requests';

/** `closed`: it is up again, or we already looked a second time. */
export type AppealTrouble = 'closed' | 'failed';

/** "See why" about one of the climber's own videos, and asking us to look at it again. */
export function useTakenDown({ id, stage, isMine }: ShownVideo, generation: number, whyFirst: boolean) {
  const { t } = useTranslation('video');
  const tell = useTell();
  const client = useQueryClient();
  const isDown = isMine && stage.kind === 'taken-down';
  const isUp = stage.kind === 'live';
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
  // The list can come in again before the page does, and then it can be up.
  useOnceShown(whyFirst && isDown, () => {
    if (isDown) {
      open();
    }
  });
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
  // Put back while they read why it was gone. The sheet goes, or it would stay in front of a video that plays.
  useEffect(() => {
    if (visible && !isDown) {
      leaveFor(() => {
        if (isUp) {
          void tell(t('takenDown.backUp'));
        }
      });
    }
  }, [visible, isDown, isUp, leaveFor, tell, t]);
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

  /** What the sheet says. It keeps its words while it slides away, also when they stopped being true. */
  const last = useRef<TakenDown | null>(null);
  if (isDown) {
    const { because, until, appeal } = stage;
    // The list can take a moment to say that we are looking again.
    last.current =
      hasAsked && appeal === 'AVAILABLE' ? { because, until: null, appeal: 'WAITING' } : { because, until, appeal };
  }
  return {
    takenDown: isMounted === null ? null : last.current,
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
