import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import { parseNamedBoardPath } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { useBoardBySlug } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useSessionBoardPath } from '../../providers/queue/queue-contexts';
import { useVideoBoards } from '../climb-videos/use-video-boards';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import type { BoardRowProps } from './BoardRow';
import type { VideoPostTarget } from './video-post-target';

const VideoBoardSheet = lazy(() => import('../climb-videos/VideoBoardSheet'));

/** The server has the last word on who sees the name. This phone only knows who surely doesn't. */
function asPickable(board: UserBoard): ClimbVideoBoard {
  const { uuid, name, gymUuid, gymName, hideLocation, isPublic, isUnlisted } = board;
  const isHidden = hideLocation || !gymUuid;
  const seenBy = isPublic && !isUnlisted ? null : 'WITH_ACCESS';
  return {
    uuid,
    name,
    gymUuid: isHidden ? null : gymUuid,
    gymName: isHidden ? null : (gymName ?? null),
    seenBy: isHidden ? 'NOBODY' : seenBy,
  };
}

/** The board of the live session, then the one that is active, if the climb is on it at all. Never by location. */
function useBoardsAtHand({ climb: { boardName }, layoutId }: VideoPostTarget): ClimbVideoBoard[] {
  const slug = parseNamedBoardPath(useSessionBoardPath())?.slug ?? null;
  const { data: sessionBoard } = useBoardBySlug(slug);
  const { data: activeBoard } = useActiveBoard();
  return useMemo(() => {
    const found: ClimbVideoBoard[] = [];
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
export function useBoardToPost(target: VideoPostTarget, onPicked?: () => void, enabled = true): BoardToPost {
  const { climb, isFromLog = false } = target;
  const { boardName } = climb;
  const atHand = useBoardsAtHand(target);
  const { choices, hasFailed, askAgain } = useVideoBoards(
    climb,
    useMemo(() => atHand.map(({ uuid }) => uuid), [atHand]),
    enabled,
  );
  /** Undefined until they picked. Null is "Don't show a board". */
  const [picked, setPicked] = useState<string | null>();
  const boards: readonly ClimbVideoBoard[] = choices?.boards ?? atHand;
  // Only the server knows which board a log was on. Until it says, or when the log has none, another
  // board would be a wrong answer that looks right, so then the climber says it.
  const guesses = isFromLog ? [choices?.loggedOnUuid] : atHand.map(({ uuid }) => uuid);
  const named = (uuid: string | null | undefined) => boards.find((each) => each.uuid === uuid) ?? null;
  const board = picked === undefined ? (guesses.map(named).find((each) => each !== null) ?? null) : named(picked);

  // `true` while the sheet is there, also on its way out.
  const { data: isMounted, visible, open, close, clearIfClosed } = useDeferredSheetData<true>();
  const pick = useCallback(
    (uuid: string | null) => {
      setPicked(uuid);
      onPicked?.();
      close();
    },
    [close, onPicked],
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
          chosenUuid={board ? board.uuid : picked}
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
