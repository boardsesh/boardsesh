import { useQuery } from '@tanstack/react-query';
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

/** Three show, and the server ranks this many so a crew of boards can share them. */
const PER_BOARD = 3;
/** New marks land once a night; an hour keeps a long session from asking again. */
const STALE_MS = 60 * 60 * 1000;

/**
 * The new-benchmarks shelves for Home (`newBenchmarksForMe`). `boardUuid` is
 * Home's selected board in gym mode; null asks for every board in crew mode.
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
  boardUuid: string | null,
  enabled: boolean,
): { shelves: NewBenchmarkShelf[] | undefined; viewerId: string | undefined } {
  const { isAuthenticated } = useAuth();
  const { userId: viewerId } = useStoredUserId(enabled && isAuthenticated);
  const { data } = useQuery({
    queryKey: newBenchmarksForMeQueryKey(viewerId ?? '', boardUuid),
    enabled: enabled && isAuthenticated && !!viewerId,
    staleTime: STALE_MS,
    retry: false,
    queryFn: async (): Promise<NewBenchmarkShelf[]> => {
      const response = await getHttpClient().request<
        GetNewBenchmarksForMeQueryResponse,
        GetNewBenchmarksForMeQueryVariables
      >(GET_NEW_BENCHMARKS_FOR_ME, { boardUuid, perBoard: PER_BOARD });
      return response.newBenchmarksForMe;
    },
  });
  return isAuthenticated && viewerId ? { shelves: data, viewerId } : { shelves: undefined, viewerId: undefined };
}
