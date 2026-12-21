import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  GET_PLAYLIST_CLIMBS,
  GET_USER_PLAYLISTS,
  type GetPlaylistClimbsQueryResponse,
  type GetUserPlaylistsQueryResponse,
} from '@boardsesh/graphql/operations';
import type { GetPlaylistClimbsInput } from '@boardsesh/graphql/operations/playlists';
import { offlineAwareRequest } from '../graphql/offline-request';

/** Where a comp's climbs come from: the board, at the category's angle. */
export type CompClimbSource = {
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
};

const CLIMBS_PAGE_SIZE = 30;

/**
 * The host's own playlists for the comp's board, the lists "Add climbs from a
 * playlist" offers. The same read the climb actions use, so it works offline
 * from the phone's copy.
 */
export function useCompPlaylists(boardType: string | null, layoutId: number | null) {
  return useQuery({
    queryKey: ['compPlaylists', boardType, layoutId] as const,
    queryFn: async () => {
      const response = await offlineAwareRequest<GetUserPlaylistsQueryResponse>(GET_USER_PLAYLISTS, {
        input: { boardType, layoutId },
      });
      return response.userPlaylists;
    },
    enabled: boardType !== null && layoutId !== null,
  });
}

/**
 * One playlist's climbs on the comp's board, a page at a time, for picking a
 * spare. Grades read at the category's angle.
 */
export function useCompPlaylistClimbs(playlistUuid: string | null, source: CompClimbSource | null) {
  return useInfiniteQuery({
    queryKey: ['compPlaylistClimbs', playlistUuid, source] as const,
    queryFn: async ({ pageParam }) => {
      if (!playlistUuid || !source) {
        return { climbs: [], hasMore: false, totalCount: 0 };
      }
      const input: GetPlaylistClimbsInput = {
        playlistId: playlistUuid,
        boardName: source.boardType,
        layoutId: source.layoutId,
        sizeId: source.sizeId,
        setIds: source.setIds,
        angle: source.angle,
        page: pageParam,
        pageSize: CLIMBS_PAGE_SIZE,
      };
      const response = await offlineAwareRequest<GetPlaylistClimbsQueryResponse>(GET_PLAYLIST_CLIMBS, { input });
      return response.playlistClimbs;
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length : undefined),
    enabled: playlistUuid !== null && source !== null,
  });
}
