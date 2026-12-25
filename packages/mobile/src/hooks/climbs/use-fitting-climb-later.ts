import { useMemo, useState } from 'react';
import type { Climb } from '@boardsesh/queue';
import type { UserBoard } from '@boardsesh/shared-schema';
import { climbLaterStore } from '@boardsesh/climb-actions';
import {
  useSmartPlaylist,
  type PlaylistClimbsView,
  type SmartPlaylistActiveBoardInput,
} from '@boardsesh/playlists-react';

/** Newest save first, on the board the request names. The Climb later screen's "Fits my board" list. */
export const FITTING_CLIMB_LATER_VIEW: PlaylistClimbsView = { onlyActiveBoard: true };

/** The first page of the saved climbs that fit one board, at one angle. */
export type FittingClimbLater = {
  /** The climber and board it was read for (`climbLaterShelfScope`). */
  scope: string;
  /** The board as the request named it, so the player pages the same list. */
  boardInput: SmartPlaylistActiveBoardInput;
  angle: number;
  /** Newest first, each mirrored the way it was saved. */
  climbs: Climb[];
  /** Every saved climb that fits, past this page too. */
  totalCount: number;
};

/** One climber on one board, whatever its angle. */
export function climbLaterShelfScope(userId: string, board: UserBoard): string {
  return [userId, board.boardType, board.layoutId, board.sizeId, board.setIds].join('|');
}

/** The climbs as the climber saved them: the same way round. The map read per climb is constant time. */
export function mirrorAsSaved(climbs: readonly Climb[], boardType: string): Climb[] {
  return climbs.map((climb) => {
    const mirrored = climbLaterStore.getSave({ boardType, climbUuid: climb.uuid })?.isMirror ?? false;
    return mirrored === (climb.mirrored ?? false) ? climb : { ...climb, mirrored };
  });
}

/**
 * The saved climbs that fit the bound board. It reads the Climb later list
 * through the shared smart-list query, so the offline read, the cached pages and
 * their upkeep are the ones the list's own screen uses.
 *
 * After an angle change the last answer stays until the new one lands, so the
 * shelf does not blink. Another board or climber starts from nothing.
 */
export function useFittingClimbLater({
  board,
  userId,
  scope,
  enabled,
}: {
  board: UserBoard | null | undefined;
  userId: string | null;
  scope: string | null;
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
  const answer = useMemo<FittingClimbLater | null>(() => {
    if (!firstPage || !scope || !board || !boardInput) {
      return null;
    }
    return {
      scope,
      boardInput,
      angle: board.angle,
      climbs: mirrorAsSaved(firstPage.climbs as Climb[], board.boardType),
      totalCount: firstPage.totalCount,
    };
  }, [firstPage, scope, board, boardInput]);
  const [lastAnswer, setLastAnswer] = useState<FittingClimbLater | null>(null);
  if (answer !== null && answer !== lastAnswer) {
    setLastAnswer(answer);
  }
  const fitting = answer ?? (lastAnswer?.scope === scope ? lastAnswer : null);
  return { fitting, failed: fitting === null && query.isError };
}
