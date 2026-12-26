import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/queue';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  useSmartPlaylist,
  type PlaylistClimbsView,
  type SmartPlaylistActiveBoardInput,
} from '@boardsesh/playlists-react';
import { asSavedClimb, saveOfListedClimb } from '../../lib/climb-later/saved-climb-view';

/**
 * Newest save first, on the board the request names, without the climbs sent
 * there at its angle. `unsentAsSaved` leaves out those sent at any other.
 */
export const FITTING_CLIMB_LATER_VIEW: PlaylistClimbsView = { onlyActiveBoard: true, hideCompleted: true };

/**
 * How many pages are read for a first climb to show. A page can hold nothing but
 * climbs sent at other angles, which only the phone leaves out. Past this many the
 * shelf stays away, rather than reading a list of years to its end.
 */
export const FITTING_CLIMB_LATER_PAGE_LIMIT = 5;

/** The first pages of the saved climbs that fit one board, at one angle, and are not sent. */
export type FittingClimbLater = {
  /** The board as the request named it, so the player pages the same list. */
  boardInput: SmartPlaylistActiveBoardInput;
  angle: number;
  /** Newest first, each the way it was saved. */
  climbs: Climb[];
  /**
   * Every one of them, past these pages too. Past them, a climb sent only at another
   * angle still counts: the server's filter looks at one.
   */
  totalCount: number;
};

/**
 * The climbs not sent yet, at any angle, the way they were saved: both by the same
 * rule as the rows of the list's own screen.
 */
export function unsentAsSaved(
  climbs: readonly Climb[],
  { boardType, layoutId, sizeId, setIds, angle }: UserBoard,
): Climb[] {
  const renderBoard = { boardName: boardType, layoutId, sizeId, setIds, angle };
  return climbs.filter((climb) => !saveOfListedClimb(climb)?.isSent).map((climb) => asSavedClimb(climb, renderBoard));
}

/**
 * The unsent saved climbs that fit the bound board. It reads the Climb later list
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
  const { query } = useSmartPlaylist({
    smartPlaylistType: 'CLIMB_LATER',
    userId: userId ?? '',
    tokenLoading: !enabled || !userId || !boardInput,
    view: FITTING_CLIMB_LATER_VIEW,
    activeBoardInput: boardInput,
  });
  // A send takes its card off at once, before the page is read again.
  const sentCount = useSyncExternalStore(
    climbLaterStore.subscribe,
    climbLaterStore.getSentCount,
    climbLaterStore.getSentCount,
  );
  const pages = enabled && !query.isPlaceholderData ? query.data?.pages : undefined;
  const found = useMemo<FittingClimbLater | null>(() => {
    if (!pages?.[0] || !board || !boardInput) {
      return null;
    }
    const listed = pages.flatMap((page) => page.climbs as Climb[]);
    const climbs = unsentAsSaved(listed, board);
    const totalCount = pages[0].totalCount - (listed.length - climbs.length);
    return { boardInput, angle: board.angle, climbs, totalCount };
    // `sentCount`: which climbs are sent is read from the store.
  }, [pages, board, boardInput, sentCount]);
  // Nothing to show so far, and there is more to read: no answer yet.
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query;
  const looksFurther =
    found?.climbs.length === 0 &&
    hasNextPage &&
    !isFetchNextPageError &&
    (pages?.length ?? 0) < FITTING_CLIMB_LATER_PAGE_LIMIT;
  useEffect(() => {
    if (looksFurther && !isFetching) {
      void fetchNextPage();
    }
    // `pages`: one that arrives at once is never seen being fetched.
  }, [looksFurther, isFetching, fetchNextPage, pages]);
  const fitting = looksFurther ? null : found;
  return { fitting, failed: fitting === null && query.isError };
}
