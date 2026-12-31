import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import type { FilmedOn } from '../../lib/climb-videos/video-place';
import { reportHandledError } from '../../lib/error-reporting';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { setClimbVideoBoard, setClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import { useVideoBoards } from '../climb-videos/use-video-boards';

const NONE: readonly string[] = [];
const NO_BOARDS: readonly never[] = [];
const VideoBoardSheet = lazy(() => import('../climb-videos/VideoBoardSheet'));

/** The board or the size as it is now, also when the list that this page was opened from says otherwise. */
export type ChangeBoard = FilmedOn & {
  namesLostBoard: boolean;
  /** Null where it can't be changed. */
  open: (() => void) | null;
  isOpen: boolean;
  sheet: ReactNode;
};

/** "Change board" on one of the climber's own videos, however old it is. */
export function useChangeBoard(video: ShownVideo, generation: number, canChange: boolean): ChangeBoard {
  const { t } = useTranslation('video');
  const client = useQueryClient();
  const { id, climb, isMine, stage } = video;
  const [changed, setChanged] = useState<(FilmedOn & { id: string }) | null>(null);
  const isChanged = changed?.id === id;
  const { board, wallSize } = isChanged ? changed : video;
  const namesLostBoard = !isChanged && video.namesLostBoard;
  /** The boards to ask about, as they were when the sheet opened: its list stays put while it slides away. */
  const { data: also, visible, open: show, close, clearIfClosed } = useDeferredSheetData<readonly string[]>();
  const [isSaving, setSaving] = useState(false);
  const isBusy = useRef(false);
  const [problem, setProblem] = useState<'notSaved' | 'sizeGone' | null>(null);
  const boardUuid = board?.uuid ?? null;
  const { choices, hasFailed: hasNoList, askAgain } = useVideoBoards(climb, also ?? NONE, { enabled: also !== null });
  const open = useCallback(() => {
    setProblem(null);
    show(boardUuid === null ? NONE : [boardUuid]);
  }, [show, boardUuid]);
  const save = async (uuid: string | null, wallSizeId: number | null = null) => {
    if (isBusy.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    // Null always goes: without a name here, others can still see one.
    // A size that the climb no longer fits on is refused, so the one it has is never sent again either.
    const isSame = wallSizeId === null ? uuid !== null && uuid === boardUuid : wallSizeId === wallSize?.id;
    if (isSame) {
      close();
      return;
    }
    isBusy.current = true;
    setProblem(null);
    setSaving(true);
    try {
      const saved = await (wallSizeId === null ? setClimbVideoBoard(id, uuid) : setClimbVideoWallSize(id, wallSizeId));
      setChanged({ id, board: saved.board, wallSize: saved.wallSize ?? null });
      refreshVideoLists(client);
      close();
    } catch (error) {
      if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_SIZE')) {
        // The climb changed since the list was made. The next one is without that size.
        setProblem('sizeGone');
        void askAgain();
        return;
      }
      reportHandledError(error, { tags: { source: 'climb-video', op: 'board' } });
      setProblem('notSaved');
    } finally {
      isBusy.current = false;
      setSaving(false);
    }
  };
  const list = () => {
    if (choices) {
      return 'ready';
    }
    return hasNoList ? 'failed' : 'loading';
  };
  const problems = { notSaved: t('place.notSaved'), sizeGone: t('place.sizeGone') };
  const now = useMemo(() => ({ board, wallSize }), [board, wallSize]);
  return {
    board,
    wallSize,
    namesLostBoard,
    // Until it is live the board goes up with it, and nobody else sees one that was taken down.
    open: canChange && isMine && stage.kind === 'live' ? open : null,
    isOpen: visible,
    sheet: also ? (
      <Suspense fallback={null}>
        <VideoBoardSheet
          boardName={climb.boardName}
          layoutId={climb.layoutId}
          boards={choices?.boards ?? NO_BOARDS}
          sizes={choices?.wallSizes}
          now={now}
          chosenUuid={namesLostBoard ? undefined : boardUuid}
          chosenSizeId={board ? null : wallSize?.id}
          note={namesLostBoard ? t('place.lost') : null}
          list={list()}
          isSaving={isSaving}
          problem={problem && problems[problem]}
          visible={visible}
          onPick={(uuid) => void save(uuid)}
          onPickSize={(wallSizeId) => void save(null, wallSizeId)}
          onAskAgain={() => void askAgain()}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
