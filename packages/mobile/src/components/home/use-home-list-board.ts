import { useMemo } from 'react';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { useMyBoards } from '../../lib/graphql/hooks';
import { useHomeBoard } from '../../lib/graphql/hooks/use-home-board';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import type { SmartPlaylistBoard } from '../../lib/smart-playlists';
import { useAuth } from '../../providers/auth-provider';

/** The boards the server has every recommendation for. Of the others it only knows what is new. */
const BOARDS_WITH_EVERY_LIST: ReadonlySet<string> = new Set(['kilter', 'tension', 'moonboard']);

export type HomeListBoard = {
  /** False until the board on the card is known, so nothing is asked for another one first. */
  isResolved: boolean;
  /** What to ask the counts for. Undefined leaves the board to the server, which takes their biggest. */
  board: SmartPlaylistBoard | undefined;
  /** What to open a list on. Undefined where the server has no such list for the board. */
  boardFor: (type: SmartPlaylistType) => SmartPlaylistBoard | undefined;
};

/**
 * The board Home's recommended lists are for: the one on Jump back in's card, so a list holds as many climbs as Home
 * says. The server refuses a board they neither own nor follow and has no lists for a spray wall. Then it picks one.
 */
export function useHomeListBoard(): HomeListBoard {
  const { isAuthenticated } = useAuth();
  const { board, boards, isResolving } = useHomeBoard();
  const { isLoading: areBoardsLoading } = useMyBoards(undefined, { enabled: isAuthenticated });
  const { data: activeBoard, isError: hasActiveBoardFailed } = useActiveBoard();
  // A stored board that can't be read leaves the home board guessed.
  const isGuess = hasActiveBoardFailed && !activeBoard;
  const isTheirs = boards.some((theirs) => theirs.uuid === board?.uuid);
  const hasLists = isTheirs && !isGuess && board?.boardType !== 'spray';
  const asked = hasLists ? board : null;
  const { uuid, sizeId, angle, boardType } = asked ?? {};
  const isResolved = !isResolving && !areBoardsLoading;

  return useMemo(() => {
    const listBoard =
      uuid !== undefined && sizeId !== undefined && angle !== undefined
        ? { boardUuid: uuid, sizeId, angle }
        : undefined;
    const hasEveryList = boardType !== undefined && BOARDS_WITH_EVERY_LIST.has(boardType);
    return {
      isResolved,
      board: listBoard,
      boardFor: (type) => (hasEveryList || type === 'RECOMMENDED_FRESH' ? listBoard : undefined),
    };
  }, [isResolved, uuid, sizeId, angle, boardType]);
}
