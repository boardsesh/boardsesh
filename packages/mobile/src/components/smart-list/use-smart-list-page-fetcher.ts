import { useCallback } from 'react';
import type { Climb } from '@boardsesh/queue';
import {
  GET_SMART_PLAYLIST,
  type GetSmartPlaylistInput,
  type GetSmartPlaylistQueryResponse,
  type SmartPlaylistType,
} from '@boardsesh/graphql/operations/playlists';
import type { SmartPlaylistActiveBoardInput } from '@boardsesh/playlists-react';
import { toQueueClimbs } from '../../lib/climb-types';
import { offlineAwareRequest } from '../../lib/graphql/offline-request';
import type { SmartRecommendationBoard } from '../../lib/playlists/smart-recommendation-board';

type PageRequest = {
  page: number;
  pageSize: number;
  board: { boardName: string; layoutId: number; sizeId: number; setIds: string; angle: number };
  signal: AbortSignal;
};

type Options = {
  smartType: SmartPlaylistType;
  userId: string;
  /** The view whose rows are on screen, with the board it was asked for. */
  settledView: { view: GetSmartPlaylistInput['view']; activeBoardInput: SmartPlaylistActiveBoardInput | undefined };
  isOwnOnly: boolean;
  isClimbLater: boolean;
  activeBoardName: string | undefined;
  /** The board a recommendation was opened for, such as Home's. */
  recommendationBoard: SmartRecommendationBoard;
  asSaved: ((climbs: Climb[]) => Climb[]) | undefined;
};

/**
 * The suggestion-refresh fetcher of a smart list: pages it scoped to the activated board's name, so
 * the play drawer's swipe walks the full computed list, under the view on screen.
 */
export function useSmartListPageFetcher({
  smartType,
  userId,
  settledView,
  isOwnOnly,
  isClimbLater,
  activeBoardName,
  recommendationBoard,
  asSaved,
}: Options) {
  const { view, activeBoardInput } = settledView;
  const { boardUuid, sizeId, angle } = recommendationBoard;
  return useCallback(
    async ({ page, pageSize, board, signal }: PageRequest) => {
      // Under a view, the board the rows on screen were asked for: after a
      // board switch the old rows stay up until the new board's land, and the
      // player must walk the rows the climber is looking at, not the next
      // board's order. With no view the list has no board of its own, so the
      // activated board scopes it.
      const settledBoardInput = view ? activeBoardInput : undefined;
      // A climb off the climber's board plays on its own: walk the climbs of that one.
      const playsOnOwnBoard = isClimbLater && board.boardName !== activeBoardName;
      const input: GetSmartPlaylistInput = {
        type: smartType,
        userId,
        boardName: (playsOnOwnBoard ? undefined : settledBoardInput?.activeBoardName) ?? board.boardName,
        page,
        pageSize,
        ...(boardUuid ? { boardUuid, sizeId, angle } : {}),
        ...(isOwnOnly
          ? {
              activeBoardName: board.boardName,
              activeLayoutId: board.layoutId,
              activeSizeId: board.sizeId,
              activeSetIds: board.setIds,
              activeAngle: board.angle,
            }
          : {}),
        // The view on screen, so the drawer swipes and Play next / Play last walk the
        // same sorted, filtered rows the climber sees.
        ...(view ? { ...settledBoardInput, view } : {}),
      };
      // `signal` is what makes backing out of a playlist actually cancel the
      // load. Without it the drain only skipped the NEXT page; the in-flight
      // request ran to completion and could still replace the queue late.
      const response = await offlineAwareRequest<GetSmartPlaylistQueryResponse>(
        GET_SMART_PLAYLIST,
        { input },
        { signal },
      );
      const pageClimbs = toQueueClimbs(response.smartPlaylist.climbs);
      return {
        climbs: asSaved ? asSaved(pageClimbs) : pageClimbs,
        hasMore: response.smartPlaylist.hasMore,
        // Counted by the same board-scoped query, so the player's "4 of 23"
        // counts the climbs it walks.
        totalCount: response.smartPlaylist.totalCount,
      };
    },
    [
      smartType,
      userId,
      view,
      activeBoardInput,
      isOwnOnly,
      isClimbLater,
      activeBoardName,
      boardUuid,
      sizeId,
      angle,
      asSaved,
    ],
  );
}
