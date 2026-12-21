import { useMemo } from 'react';
import { toBoardName } from '@boardsesh/board-config';
import type { BoardName } from '@boardsesh/shared-schema';
import type { CompSetup } from '@boardsesh/graphql/operations/comps';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';

export type CompBoard = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  /** Comma-joined, as the board row and the thumbnails both have it. */
  setIds: string;
};

/**
 * The comp's board as the climb thumbnails need it. `CompSetup` names the
 * board but carries no layout, size or sets, so they come from the gym's
 * board list. Null until it loads, or when the board left the gym.
 */
export function useCompBoard(setup: Pick<CompSetup, 'gymUuid' | 'boardUuid'> | null): CompBoard | null {
  const boardsQuery = useGymBoards(setup?.gymUuid ?? null);
  const row = boardsQuery.data?.find((board) => board.uuid === setup?.boardUuid) ?? null;
  return useMemo(() => {
    const boardName = row ? toBoardName(row.boardType) : null;
    if (!row || !boardName) {
      return null;
    }
    return { boardName, layoutId: row.layoutId, sizeId: row.sizeId, setIds: row.setIds };
  }, [row]);
}
