import { useMemo } from 'react';
import type { Climb } from '@boardsesh/queue';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  useSmartPlaylist,
  type PlaylistClimbsView,
  type SmartPlaylistActiveBoardInput,
} from '@boardsesh/playlists-react';
import { asSavedClimb } from '../../lib/climb-later/saved-climb-view';

/** Newest save first, on the board the request names. The Climb later screen's "Fits my board" list. */
export const FITTING_CLIMB_LATER_VIEW: PlaylistClimbsView = { onlyActiveBoard: true };

/** The first page of the saved climbs that fit one board, at one angle. */
export type FittingClimbLater = {
  /** The board as the request named it, so the player pages the same list. */
  boardInput: SmartPlaylistActiveBoardInput;
  angle: number;
  /** Newest first, each the way it was saved. */
  climbs: Climb[];
  /** Every saved climb that fits, past this page too. */
  totalCount: number;
};

/** The climbs the way they were saved, by the same rule as the rows of the list's own screen. */
export function asSavedOnBoard(
  climbs: readonly Climb[],
  { boardType, layoutId, sizeId, setIds, angle }: UserBoard,
): Climb[] {
  const renderBoard = { boardName: boardType, layoutId, sizeId, setIds, angle };
  return climbs.map((climb) => asSavedClimb(climb, renderBoard));
}

/**
 * The saved climbs that fit the bound board. It reads the Climb later list
 * through the shared smart-list query, so the offline read, the cached pages and
 * their upkeep are the ones the list's own screen uses.
 *
 * Only ever the answer for this climber, board and angle. An older one could hold
 * climbs sent since, and its cards would queue at an angle the wall has left.
 */
export function useFittingClimbLater({
  board,
  userId,
  enabled,
}: {
  board: UserBoard | null | undefined;
  userId: string | null;
  enabled: boolean;
}): { fitting: FittingClimbLater | null; failed: boolean } {
  const boardInput = useMemo<SmartPlaylistActiveBoardInput | undefined>(
    () =>
      board
        ? {
            activeBoardName: board.boardType,
            activeAngle: board.angle,
            activeLayoutId: board.layoutId,
            activeSizeId: board.sizeId,
            activeSetIds: board.setIds,
          }
        : undefined,
    [board],
  );
  // The default page size: the key does not name one, and the list's own screen
  // caches its "Fits my board" pages under the same key.
  const { query } = useSmartPlaylist({
    smartPlaylistType: 'CLIMB_LATER',
    userId: userId ?? '',
    tokenLoading: !enabled || !userId || !boardInput,
    view: FITTING_CLIMB_LATER_VIEW,
    activeBoardInput: boardInput,
  });
  const firstPage = enabled && !query.isPlaceholderData ? query.data?.pages[0] : undefined;
  const fitting = useMemo<FittingClimbLater | null>(() => {
    if (!firstPage || !board || !boardInput) {
      return null;
    }
    return {
      boardInput,
      angle: board.angle,
      climbs: asSavedOnBoard(firstPage.climbs as Climb[], board),
      totalCount: firstPage.totalCount,
    };
  }, [firstPage, board, boardInput]);
  return { fitting, failed: fitting === null && query.isError };
}
