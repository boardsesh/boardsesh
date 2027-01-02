import { useCallback } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useSetActiveBoard } from '../graphql/use-active-board';
import { noteExplicitBoardPick } from '../gym-arrival/arrival-store';

/**
 * `useSetActiveBoard` for a board the climber chose themselves: in the picker or a
 * sheet, through a board link, by way of a benchmark, or by saying yes to "switch to
 * that board" on connecting to another one. It also tells gym arrival,
 * before the write, so the app never moves them off it at this gym
 * (docs/product/gym-arrival.md). A session join is not a pick, and neither is an
 * angle or a name that changed.
 */
export function usePickActiveBoard(): ReturnType<typeof useSetActiveBoard> {
  const setActiveBoard = useSetActiveBoard();
  return useCallback(
    (board: UserBoard, isOperationCurrent?: () => boolean) => {
      noteExplicitBoardPick(board);
      return isOperationCurrent === undefined ? setActiveBoard(board) : setActiveBoard(board, isOperationCurrent);
    },
    [setActiveBoard],
  );
}
