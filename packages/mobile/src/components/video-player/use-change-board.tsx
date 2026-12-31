import { lazy, Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { setClimbVideoBoard, type ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { useVideoBoards } from '../climb-videos/use-video-boards';

const NONE: readonly string[] = [];
const VideoBoardSheet = lazy(() => import('../climb-videos/VideoBoardSheet'));

export type ChangeBoard = {
  /** The board as it is now, also when the list that this page was opened from says otherwise. */
  board: ClimbVideoBoard | null;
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
  const [changed, setChanged] = useState<{ id: string; board: ClimbVideoBoard | null } | null>(null);
  const isChanged = changed?.id === id;
  const board = isChanged ? changed.board : video.board;
  const namesLostBoard = !isChanged && video.namesLostBoard;
  /** The boards to ask about, as they were when the sheet opened: its list stays put while it slides away. */
  const { data: also, visible, open: show, close, clearIfClosed } = useDeferredSheetData<readonly string[]>();
  const [isSaving, setSaving] = useState(false);
  const isBusy = useRef(false);
  const [hasFailed, setFailed] = useState(false);
  const boardUuid = board?.uuid ?? null;
  const { choices, hasFailed: hasNoList, askAgain } = useVideoBoards(climb, also ?? NONE, { enabled: also !== null });
  const open = useCallback(() => {
    setFailed(false);
    show(boardUuid === null ? NONE : [boardUuid]);
  }, [show, boardUuid]);
  const save = async (uuid: string | null) => {
    if (isBusy.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    // Null always goes: without a name here, others can still see one.
    if (uuid !== null && uuid === boardUuid) {
      close();
      return;
    }
    isBusy.current = true;
    setFailed(false);
    setSaving(true);
    try {
      const { board: saved } = await setClimbVideoBoard(id, uuid);
      setChanged({ id, board: saved });
      refreshVideoLists(client);
      close();
    } catch (error) {
      reportHandledError(error, { tags: { source: 'climb-video', op: 'board' } });
      setFailed(true);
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
  return {
    board,
    namesLostBoard,
    // Until it is live the board goes up with it, and nobody else sees one that was taken down.
    open: canChange && isMine && stage.kind === 'live' ? open : null,
    isOpen: visible,
    sheet: also ? (
      <Suspense fallback={null}>
        <VideoBoardSheet
          boardName={climb.boardName}
          boards={choices?.boards ?? (board ? [board] : [])}
          chosenUuid={namesLostBoard ? undefined : boardUuid}
          note={namesLostBoard ? t('place.lost') : null}
          list={list()}
          isSaving={isSaving}
          problem={hasFailed ? t('place.notSaved') : null}
          visible={visible}
          onPick={(uuid) => void save(uuid)}
          onAskAgain={() => void askAgain()}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
