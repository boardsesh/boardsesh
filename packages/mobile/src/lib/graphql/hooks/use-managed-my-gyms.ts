import { useInfiniteQuery } from '@tanstack/react-query';
import { GET_MY_GYMS, type GetMyGymsQueryResponse, type GetMyGymsQueryVariables } from '@boardsesh/graphql';
import { getHttpClient } from '../client';
import { requestForGymViewer } from './use-gym-reporting';

const PAGE_SIZE = 50;

/**
 * Which slice of `myGyms` a list reads. Both always include gyms the viewer owns
 * or holds a member row on (the server ORs those in); `managed` adds gyms a
 * community role covers, `followed` adds gyms the viewer follows.
 */
type MyGymsScope = 'managed' | 'followed';

function useViewerMyGyms(viewerId: string | undefined, scope: MyGymsScope) {
  return useInfiniteQuery({
    // Under `['myGyms']`, so a follow, a claim or a gym edit refreshes both lists.
    queryKey: ['myGyms', viewerId, scope],
    enabled: !!viewerId,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      if (!viewerId) {
        throw new Error('A signed-in viewer is required');
      }
      const input =
        scope === 'managed'
          ? { includeManaged: true, limit: PAGE_SIZE, offset: pageParam }
          : { includeFollowed: true, limit: PAGE_SIZE, offset: pageParam };
      const result = await requestForGymViewer(viewerId, () =>
        getHttpClient().request<GetMyGymsQueryResponse, GetMyGymsQueryVariables>({
          document: GET_MY_GYMS,
          signal,
          variables: { input },
        }),
      );
      return result.myGyms;
    },
    getNextPageParam: (lastPage, _pages, offset) =>
      lastPage.hasMore && lastPage.gyms.length > 0 ? offset + lastPage.gyms.length : undefined,
  });
}

/** The gyms the viewer runs: owned, a member row, or covered by a community role. */
export function useManagedMyGyms(viewerId: string | undefined) {
  return useViewerMyGyms(viewerId, 'managed');
}

/**
 * The gyms the viewer follows, plus the owned and member gyms the server always
 * includes. Your gyms drops those (`buildYourGymsItems`), so a gym is listed once.
 */
export function useFollowedMyGyms(viewerId: string | undefined) {
  return useViewerMyGyms(viewerId, 'followed');
}
