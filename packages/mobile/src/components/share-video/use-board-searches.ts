import { useCallback, useMemo, useState } from 'react';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { DEFAULT_CLIMB_FILTER_STATE, toClimbSearchInput } from '@boardsesh/climb-filters';
import { offlineAwareRequest } from '../../lib/graphql/offline-request';
import { SEARCH_CLIMBS, type SearchClimbsQueryResponse } from '../../lib/graphql/operations';
import { SEARCH_CLIMBS_QUERY_KEY } from '../../lib/graphql/query-keys';
import type { SearchedBoard } from '../../lib/share-video/searched-boards';
import type { BoardResults } from '../../lib/share-video/which-climb-list';

const PAGE_SIZE = 20;
const STALE_AFTER_MS = 60_000;
const FIRST_PAGE_ONLY: ReadonlyMap<string, number> = new Map();
/** The Climbs list hides routes until somebody asks for them. A video can be of one. */
const EVERY_KIND = { ...DEFAULT_CLIMB_FILTER_STATE, routes: true };

/** It has nothing to show and won't get anything: it failed, or it waits for a signal that may take hours. */
export const isStuck = ({
  isError,
  isPending,
  fetchStatus,
}: Pick<UseQueryResult, 'isError' | 'isPending' | 'fetchStatus'>) => isError || (isPending && fetchStatus === 'paused');

/** Looks a name up on each of the climber's boards at once. More from one board comes a page at a time. */
export function useBoardSearches(boards: readonly SearchedBoard[], name: string) {
  const client = useQueryClient();
  const [asked, setAsked] = useState({ name, pages: FIRST_PAGE_ONLY });
  const pages = asked.name === name ? asked.pages : FIRST_PAGE_ONLY;
  const searches = useMemo(
    () =>
      name.length === 0
        ? []
        : boards.flatMap((board) =>
            Array.from({ length: pages.get(board.key) ?? 1 }, (_, page) => ({
              board,
              input: toClimbSearchInput(EVERY_KIND, board.config, { page, pageSize: PAGE_SIZE }, { name }),
            })),
          ),
    [boards, name, pages],
  );
  const combine = useCallback(
    (answers: UseQueryResult<SearchClimbsQueryResponse>[]) => ({
      results: boards.map((board): BoardResults => {
        const own = answers.filter((_, index) => searches[index]?.board === board);
        const last = own.at(-1);
        return {
          board,
          climbs: own.flatMap(({ data }) => data?.searchClimbs.climbs ?? []),
          // Until a further page is there, the row that asked for it stays.
          hasMore: last?.data?.searchClimbs.hasMore ?? own.length > 1,
          isLoadingMore: own.length > 1 && last?.isFetching === true,
        };
      }),
      isSearching: answers.some(({ isLoading }) => isLoading),
      stuck: boards.flatMap(({ key }) =>
        answers.some((answer, index) => searches[index]?.board.key === key && isStuck(answer)) ? [key] : [],
      ),
    }),
    [boards, searches],
  );
  const { results, isSearching, stuck } = useQueries({
    queries: searches.map(({ input }) => ({
      queryKey: [...SEARCH_CLIMBS_QUERY_KEY, input],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        offlineAwareRequest<SearchClimbsQueryResponse>(SEARCH_CLIMBS, { input }, { signal }),
      staleTime: STALE_AFTER_MS,
    })),
    combine,
  });

  const retry = useCallback(
    () =>
      void client.refetchQueries({
        queryKey: SEARCH_CLIMBS_QUERY_KEY,
        type: 'active',
        predicate: ({ state }) => state.status === 'error',
      }),
    [client],
  );
  const showMore = useCallback(
    (key: string) => {
      // Another board that failed gets a second go, and is no reason to keep the next page of this one back.
      retry();
      if (stuck.includes(key)) {
        return;
      }
      setAsked({ name, pages: new Map(pages).set(key, (pages.get(key) ?? 1) + 1) });
    },
    [stuck, retry, name, pages],
  );
  return { results, isSearching, hasFailed: stuck.length > 0, retry, showMore };
}
