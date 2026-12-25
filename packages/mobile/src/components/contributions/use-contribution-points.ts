// The two reads behind "Your points" (#8409): the standing and the paged
// history. Network only (docs/data/offline-reads.md, Bucket 3): no SQLite and
// no persisted copy, so with no signal the screen shows the standard placard.

import { queryOptions, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasGraphqlErrorCode } from '@boardsesh/graphql/errors';
import {
  GET_MY_CONTRIBUTION_HISTORY,
  GET_MY_CONTRIBUTION_STANDING,
  type ContributionHistoryGroup,
  type ContributionHistoryPage,
  type GetMyContributionHistoryQueryResponse,
  type GetMyContributionHistoryQueryVariables,
  type GetMyContributionStandingQueryResponse,
} from '@boardsesh/graphql/operations';
import { useCallback, useEffect, useMemo } from 'react';
import { getHttpClient } from '../../lib/graphql/client';
import { shouldRetryQuery } from '../../lib/graphql/query-retry';

export const CONTRIBUTION_HISTORY_PAGE_SIZE = 30;
const STALE_MS = 60_000;
const EMPTY_GROUPS: ContributionHistoryGroup[] = [];
const EMPTY_PAGE: ContributionHistoryPage = { groups: [], cursor: null, hasMore: false };

export const contributionQueryKeys = {
  standing: (userId: string | undefined) => ['contributionStanding', userId ?? ''] as const,
  history: (userId: string | undefined) => ['contributionHistory', userId ?? ''] as const,
};

/** The standing read, shared by the hook and the drawer's prefetch. */
export function contributionStandingQueryOptions(userId: string | undefined) {
  return queryOptions({
    queryKey: contributionQueryKeys.standing(userId),
    staleTime: STALE_MS,
    queryFn: async () => {
      const response =
        await getHttpClient().request<GetMyContributionStandingQueryResponse>(GET_MY_CONTRIBUTION_STANDING);
      return response.myContributionStanding;
    },
  });
}

/** The standing, or null when signed out or while the server flag is off. Drives the Profile's Points shelf too. */
export function useContributionStanding(userId: string | undefined, enabled = true) {
  return useQuery({ ...contributionStandingQueryOptions(userId), enabled: !!userId && enabled });
}

export async function fetchContributionHistoryPage(after: string | null): Promise<ContributionHistoryPage> {
  const variables: GetMyContributionHistoryQueryVariables = { first: CONTRIBUTION_HISTORY_PAGE_SIZE, after };
  const response = await getHttpClient().request<GetMyContributionHistoryQueryResponse>(
    GET_MY_CONTRIBUTION_HISTORY,
    variables,
  );
  // Null means the flag went off between the two reads: an empty history, not an error.
  return response.myContributionHistory ?? EMPTY_PAGE;
}

/** A cursor the server refused (BAD_USER_INPUT): the pages so far are stale, so read again from the top. */
export function isRefusedCursorError(error: unknown): boolean {
  return hasGraphqlErrorCode(error, 'BAD_USER_INPUT');
}

/** The history, one page per end-reach. */
export function useContributionHistory(userId: string | undefined, enabled = true) {
  const queryClient = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: contributionQueryKeys.history(userId),
    enabled: !!userId && enabled,
    staleTime: STALE_MS,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchContributionHistoryPage(pageParam),
    getNextPageParam: (lastPage) => (lastPage.hasMore && lastPage.cursor ? lastPage.cursor : undefined),
    // A refused cursor never gets better on a retry: restart instead (the effect below).
    retry: (failureCount, error) => !isRefusedCursorError(error) && shouldRetryQuery(failureCount, error),
  });
  const { data, error, hasNextPage, isFetching, fetchNextPage } = query;
  const groups = useMemo(() => data?.pages.flatMap((page) => page.groups) ?? EMPTY_GROUPS, [data]);

  // A refused cursor, on the next page or on a refetch of the stored ones, makes
  // every loaded page stale: drop them all and read again from page 1. Only with
  // pages loaded: a reset clears them, so page 1 failing can never loop.
  const refusedCursor = data != null && isRefusedCursorError(error);
  useEffect(() => {
    if (refusedCursor) {
      void queryClient.resetQueries({ queryKey: contributionQueryKeys.history(userId), exact: true });
    }
  }, [refusedCursor, queryClient, userId]);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [hasNextPage, isFetching, fetchNextPage]);

  return { query, groups, loadMore };
}
