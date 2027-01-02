import { useCallback } from 'react';
import { useQuery, type QueryStatus, type FetchStatus } from '@tanstack/react-query';
import {
  GET_NEW_BENCHMARKS_FOR_ME,
  type GetNewBenchmarksForMeQueryResponse,
  type GetNewBenchmarksForMeQueryVariables,
  type NewBenchmarkShelf,
} from '@boardsesh/graphql/operations';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { getHttpClient } from '../../lib/graphql/client';
import { newBenchmarksForMeQueryKey } from '../../lib/graphql/query-keys';
import { useAuth } from '../../providers/auth-provider';

/** New marks land once a night; an hour keeps a long session from asking again. */
const STALE_MS = 60 * 60 * 1000;

/**
 * The new-benchmarks shelves (`newBenchmarksForMe`), for every board the climber
 * owns or follows. Home asks for 10 climbs a shelf, its See all list for 50.
 *
 * `shelves` is `undefined` until there is an answer: while signed out, before the viewer id
 * is read, while loading, and with no signal before the first answer. The
 * shelf draws nothing in every one of those cases.
 *
 * Network only, never persisted (`docs/data/offline-reads.md`): React Query
 * keeps the last answer for the session, so a shelf that loaded stays through a
 * lost signal.
 */
export function useNewBenchmarkShelves(
  enabled: boolean,
  perBoard: number,
): {
  shelves: NewBenchmarkShelf[] | undefined;
  viewerId: string | undefined;
  status: QueryStatus;
  fetchStatus: FetchStatus;
  refetch: () => void;
} {
  const { isAuthenticated } = useAuth();
  const { userId: viewerId } = useStoredUserId(enabled && isAuthenticated);
  const { data, status, fetchStatus, refetch } = useQuery({
    queryKey: newBenchmarksForMeQueryKey(viewerId ?? '', perBoard),
    enabled: enabled && isAuthenticated && !!viewerId,
    staleTime: STALE_MS,
    retry: false,
    queryFn: async (): Promise<NewBenchmarkShelf[]> => {
      const response = await getHttpClient().request<
        GetNewBenchmarksForMeQueryResponse,
        GetNewBenchmarksForMeQueryVariables
      >(GET_NEW_BENCHMARKS_FOR_ME, {
        // Always null: recorded screenshot fixtures are keyed on these variables.
        boardUuid: null,
        perBoard,
      });
      return response.newBenchmarksForMe;
    },
  });
  const retry = useCallback(() => void refetch({ cancelRefetch: false }), [refetch]);
  const signedIn = isAuthenticated && !!viewerId;
  return {
    shelves: signedIn ? data : undefined,
    viewerId: signedIn ? viewerId : undefined,
    status,
    fetchStatus,
    refetch: retry,
  };
}
