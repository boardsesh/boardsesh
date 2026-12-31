import { useCallback, useMemo, useState } from 'react';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { offlineAwareRequest } from '../../lib/graphql/offline-request';
import { SEARCH_CLIMBS, type SearchClimbsQueryResponse } from '../../lib/graphql/operations';
import { SEARCH_CLIMBS_QUERY_KEY } from '../../lib/graphql/query-keys';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { withActiveSprayWall } from '../../lib/spray/active-spray-wall';
import { boardSearch } from '../../lib/which-climb/board-search';
import type { SearchedBoard } from '../../lib/which-climb/searched-boards';
import type { BoardResults } from '../../lib/which-climb/which-climb-list';

const STALE_AFTER_MS = 60_000;
const FIRST_PAGE_ONLY: ReadonlyMap<string, number> = new Map();

/** It has nothing to show and won't get anything: it failed, or it waits for a signal that may take hours. */
export const isStuck = ({
  isError,
  isPending,
  fetchStatus,
}: Pick<UseQueryResult, 'isError' | 'isPending' | 'fetchStatus'>) => isError || (isPending && fetchStatus === 'paused');

/**
 * Looks a name up on each of the climber's boards at once, or the holds that are marked on one of them. More from one
 * board comes a page at a time.
 */
export function useBoardSearches(boards: readonly SearchedBoard[], name: string) {
  const client = useQueryClient();
  const { data: activeBoard } = useActiveBoard();
  const wanted = useMemo(() => JSON.stringify([name, ...boards.flatMap(({ holds }) => holds ?? [])]), [name, boards]);
  const [asked, setAsked] = useState({ wanted, pages: FIRST_PAGE_ONLY });
  const pages = asked.wanted === wanted ? asked.pages : FIRST_PAGE_ONLY;
  const searches = useMemo(
    () =>
      boards.flatMap((board) =>
        name.length === 0 && !board.holds
          ? []
          : Array.from({ length: pages.get(board.key) ?? 1 }, (_, page) => ({
              board,
              page,
              input: withActiveSprayWall(boardSearch(board, name, page), activeBoard),
            })),
      ),
    [boards, name, pages, activeBoard],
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
      /** The first page of a board was never here, nor did it fail. Another go at one keeps the rows that are there. */
      isOpening: answers.some(
        ({ isLoading, errorUpdateCount }, index) => isLoading && errorUpdateCount === 0 && searches[index]?.page === 0,
      ),
      stuck: boards.flatMap(({ key }) =>
        answers.some((answer, index) => searches[index]?.board.key === key && isStuck(answer)) ? [key] : [],
      ),
    }),
    [boards, searches],
  );
  const { results, isSearching, isOpening, stuck } = useQueries({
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
      setAsked({ wanted, pages: new Map(pages).set(key, (pages.get(key) ?? 1) + 1) });
    },
    [stuck, retry, wanted, pages],
  );
  return { results, isSearching, isOpening, hasFailed: stuck.length > 0, retry, showMore };
}
