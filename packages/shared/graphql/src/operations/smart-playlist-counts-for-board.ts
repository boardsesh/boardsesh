import { gql } from 'graphql-request';
import type { GetMySmartPlaylistCountsQueryResponse } from './playlists';

export type GetMySmartPlaylistCountsForBoardQueryVariables = {
  boardUuid: string;
  sizeId?: number | null;
  angle?: number | null;
};

export type GetMySmartPlaylistCountsForBoardQueryResponse = GetMySmartPlaylistCountsQueryResponse;

/**
 * The smart-list counts with the recommendations for one board. Its own operation, so
 * `GET_MY_SMART_PLAYLIST_COUNTS` keeps the text the screenshot recordings are keyed on.
 */
export const GET_MY_SMART_PLAYLIST_COUNTS_FOR_BOARD = gql`
  query GetMySmartPlaylistCountsForBoard($boardUuid: String!, $sizeId: Int, $angle: Int) {
    mySmartPlaylistCounts(boardUuid: $boardUuid, sizeId: $sizeId, angle: $angle) {
      type
      count
    }
  }
`;
