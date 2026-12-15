import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  GET_USER_BETA_LINKS,
  type GetUserBetaLinksQueryResponse,
  type GetUserBetaLinksQueryVariables,
  type RecentBetaLinkGqlRow,
} from '@boardsesh/graphql/operations/beta-links';
import { betaLinkIdentity, isBetaVideoUrl, type BetaLink } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { mapBetaLink } from '../../beta-video-url';
import { getHttpClient } from '../client';

export type RecentBetaVideo = Omit<RecentBetaLinkGqlRow, 'betaLink'> & { betaLink: BetaLink };

export type UseUserBetaLinksResult = {
  /** Accumulated, deduped, video-only beta links across all loaded pages. */
  videos: RecentBetaVideo[];
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  /** The initial page failed. An end-reach failure keeps the existing videos. */
  hasError: boolean;
  loadMore: () => void;
  refetch: () => void;
};

/**
 * A climber's beta shelf and grid share one invalidatable, offset-paged read.
 * The viewer belongs in the key because the server filters each video's audience.
 * A page advances by its raw row count, before video filtering or deduplication.
 */
export function useUserBetaLinks(
  userId: string | null | undefined,
  pageSize = 20,
  enabled = true,
): UseUserBetaLinksResult {
  const active = enabled && !!userId;
  const { userId: viewerId, isLoading: viewerLoading } = useStoredUserId(active);
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ['userBetaLinks', userId ?? null, pageSize, viewerId ?? null] as const,
    [userId, pageSize, viewerId],
  );
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      getHttpClient().request<GetUserBetaLinksQueryResponse, GetUserBetaLinksQueryVariables>({
        document: GET_USER_BETA_LINKS,
        variables: { userId: userId!, limit: pageSize, offset: pageParam },
        signal,
      }),
    getNextPageParam: (lastPage, _pages, lastOffset) =>
      lastPage.userBetaLinks.length === pageSize ? lastOffset + pageSize : undefined,
    enabled: active && !viewerLoading,
    retry: false,
  });
  const videos = useMemo(() => {
    if (!active) {
      return [];
    }
    const seenIdentities = new Set<string>();
    const accumulated: RecentBetaVideo[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const row of page.userBetaLinks) {
        const betaLink = mapBetaLink(row.betaLink);
        const identity = betaLinkIdentity(betaLink.link);
        if (!isBetaVideoUrl(betaLink.link) || seenIdentities.has(identity)) {
          continue;
        }
        seenIdentities.add(identity);
        accumulated.push({ ...row, betaLink });
      }
    }
    return accumulated;
  }, [active, query.data]);
  const loadMore = useCallback(() => {
    if (active && query.hasNextPage && !query.isFetching) {
      // Rapid end-reach callbacks reuse the running page rather than cancelling
      // it and issuing the same offset twice.
      void query.fetchNextPage({ cancelRefetch: false });
    }
  }, [active, query.hasNextPage, query.isFetching, query.fetchNextPage]);
  const refetch = useCallback(() => {
    if (active && !viewerLoading) {
      // Manual retry starts at page zero, matching the original shelf contract.
      void queryClient.resetQueries({ queryKey, exact: true });
    }
  }, [active, viewerLoading, queryClient, queryKey]);

  return {
    videos,
    isLoading: active && (viewerLoading || query.isLoading),
    isLoadingMore: active && query.isFetchingNextPage,
    hasMore: active && query.hasNextPage,
    hasError: active && query.isError && !query.data,
    loadMore,
    refetch,
  };
}
