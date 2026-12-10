import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  GET_USER_PUBLIC_PLAYLISTS,
  type DiscoverablePlaylist,
  type GetUserPublicPlaylistsQueryResponse,
  type GetUserPublicPlaylistsQueryVariables,
} from '@boardsesh/graphql/operations/playlists';
import { getHttpClient } from '../graphql/client';

export const USER_PUBLIC_PLAYLISTS_QUERY_KEY = 'userPublicPlaylists';

/** A shelf shows one page; the See all list pages on. */
export const USER_PUBLIC_PLAYLISTS_SHELF_SIZE = 20;

/**
 * A climber's public playlists from every board (#8387): their profile shelf,
 * its See all list and a playlist's "More by" shelf. Paged by the server's
 * page number. `excludeUuid` drops one playlist (the one on screen) from the
 * rows without changing the request, so the shelf and the profile share a
 * cache entry.
 */
export function useUserPublicPlaylists(
  userId: string | undefined,
  { pageSize = USER_PUBLIC_PLAYLISTS_SHELF_SIZE, excludeUuid }: { pageSize?: number; excludeUuid?: string } = {},
) {
  const query = useInfiniteQuery({
    queryKey: [USER_PUBLIC_PLAYLISTS_QUERY_KEY, userId, pageSize],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (!userId) {
        throw new Error('Cannot load public playlists without a user id.');
      }
      const variables: GetUserPublicPlaylistsQueryVariables = {
        input: { userId, page: Number(pageParam), pageSize },
      };
      const response = await getHttpClient().request<
        GetUserPublicPlaylistsQueryResponse,
        GetUserPublicPlaylistsQueryVariables
      >(GET_USER_PUBLIC_PLAYLISTS, variables);
      return response.userPublicPlaylists;
    },
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length : undefined),
    enabled: !!userId,
  });
  const { data } = query;
  const playlists = useMemo<DiscoverablePlaylist[]>(() => {
    const rows = data?.pages.flatMap((page) => page.playlists) ?? [];
    return excludeUuid ? rows.filter((playlist) => playlist.uuid !== excludeUuid) : rows;
  }, [data, excludeUuid]);
  return { query, playlists };
}
