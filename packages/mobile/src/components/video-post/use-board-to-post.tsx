import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import { parseNamedBoardPath } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { useBoardBySlug } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useSessionBoardPath } from '../../providers/queue/queue-contexts';
import { useVideoBoards, type PickableBoard } from '../climb-videos/use-video-boards';
import type { BoardRowProps } from './BoardRow';
import type { VideoPostTarget } from './video-post-target';

const VideoBoardSheet = lazy(() => import('../climb-videos/VideoBoardSheet'));

/** The server has the last word on what others see. This phone only knows when they surely don't. */
function asPickable({ uuid, name, gymUuid, gymName, hideLocation }: UserBoard): PickableBoard {
  const isHidden = hideLocation || !gymUuid;
  return {
    uuid,
    name,
    gymUuid: isHidden ? null : gymUuid,
    gymName: isHidden ? null : (gymName ?? null),
    isShown: isHidden ? false : null,
  };
}

/** The board of the live session, then the one that is active, if the climb is on it at all. Never by location. */
function useBoardsAtHand({ climb: { boardName }, layoutId }: VideoPostTarget): PickableBoard[] {
  const slug = parseNamedBoardPath(useSessionBoardPath())?.slug ?? null;
  const { data: sessionBoard } = useBoardBySlug(slug);
  const { data: activeBoard } = useActiveBoard();
  return useMemo(() => {
    const found: PickableBoard[] = [];
    for (const board of [sessionBoard, activeBoard]) {
      const fits = board && board.boardType === boardName && board.layoutId === layoutId;
      if (fits && found.every(({ uuid }) => uuid !== board.uuid)) {
        found.push(asPickable(board));
      }
    }
    return found;
  }, [sessionBoard, activeBoard, boardName, layoutId]);
}

export type BoardToPost = {
  /** What goes along with the video. */
  boardUuid: string | null;
  /** Null when they have no board that fits. */
  row: Pick<BoardRowProps, 'board' | 'boardName' | 'onPress'> | null;
  sheet: ReactNode;
};

/** The board that a new video names: a good guess until the climber says otherwise. */
export function useBoardToPost(target: VideoPostTarget): BoardToPost {
  const { climb, isFromLog = false } = target;
  const { boardName } = climb;
  const atHand = useBoardsAtHand(target);
  const { choices, hasFailed, askAgain } = useVideoBoards(
    climb,
    useMemo(() => atHand.map(({ uuid }) => uuid), [atHand]),
  );
  /** Undefined until they picked. Null is "Don't show a board". */
  const [picked, setPicked] = useState<string | null>();
  const boards: readonly PickableBoard[] = choices?.boards ?? atHand;
  const guesses = [isFromLog ? choices?.loggedOnUuid : null, ...atHand.map(({ uuid }) => uuid)];
  const named = (uuid: string | null | undefined) => boards.find((each) => each.uuid === uuid) ?? null;
  const board = picked === undefined ? (guesses.map(named).find((each) => each !== null) ?? null) : named(picked);

  // `true` while the sheet is there, also on its way out.
  const { data: isMounted, visible, open, close, clearIfClosed } = useDeferredSheetData<true>();
  const pick = useCallback(
    (uuid: string | null) => {
      setPicked(uuid);
      close();
    },
    [close],
  );
  const onPress = useCallback(() => open(true), [open]);
  const list = () => {
    if (choices) {
      return 'ready';
    }
    return hasFailed ? 'failed' : 'loading';
  };
  return {
    boardUuid: board?.uuid ?? null,
    row: boards.length > 0 ? { board, boardName, onPress } : null,
    sheet: isMounted ? (
      <Suspense fallback={null}>
        <VideoBoardSheet
          boardName={boardName}
          boards={boards}
          chosenUuid={board?.uuid ?? null}
          list={list()}
          visible={visible}
          onPick={pick}
          onAskAgain={() => void askAgain()}
          onClose={close}
          onFullyDismissed={clearIfClosed}
        />
      </Suspense>
    ) : null,
  };
}
