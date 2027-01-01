import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import {
  GET_PROFILE_CHARTS,
  GET_USER_TICK_COUNTS_BY_BOARD,
  GET_USER_PROFILE_STATS,
  GET_USER_CLIMB_PERCENTILE,
  GET_USER_ASCENTS_FEED,
  GET_USER_GROUPED_ASCENTS_FEED,
  GET_USER_ASCENTS_FEED_WITH_SESSIONS,
  GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS,
  GET_USER_ASCENT_CAPTION_MATCHES,
  GET_ACTIVITY_FEED,
  GET_SESSION_GROUPED_FEED,
  type GetProfileChartsQueryResponse,
  type ProfileChartData,
  type ProfileSummaryInput,
  type GetUserTickCountsByBoardQueryResponse,
  type GetUserProfileStatsQueryResponse,
  type GetUserClimbPercentileQueryResponse,
  type LogbookAscentsFeedResponse,
  type LogbookGroupedAscentsFeedResponse,
  type GetUserAscentsFeedQueryVariables,
  type GetUserAscentCaptionMatchesQueryResponse,
  type GetUserAscentCaptionMatchesQueryVariables,
  type GetActivityFeedQueryResponse,
  type GetSessionGroupedFeedQueryResponse,
} from '@boardsesh/graphql/operations';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import { isAuthCredentialGenerationCurrent } from '../../auth-store';
import type { ActivityFeedInput } from '@boardsesh/shared-schema';
import { getHttpClient } from '../client';
import { usePrivacyCredentialScope } from '../../../hooks/use-privacy-scoped-state';
import { useSessionArtworkRequest } from './use-session-artwork-request';

const PROFILE_STALE_TIME_MS = 30 * 1000;
const FEED_PAGE_SIZE = 20;

/**
 * The You-page aggregate charts, profile stats and percentile refetch when
 * something says the data changed, never just because the app came back
 * to the foreground.
 *
 * What says it changed: a tick save/edit/delete (board-react's tick hooks) and a
 * synced or drained `boardsesh_ticks` row (TABLE_INVALIDATE_KEYS) invalidate
 * these keys. The caller passes `onScreen: false` while the You screen is not
 * on screen, which disables the queries: an invalidation only marks the data
 * stale, and re-enabling on focus refetches it then. So a tick logged from the
 * climb screen is on the You page the moment the climber opens it, without
 * costing the backend a refetch per tick in between.
 *
 * `enabled`, not `subscribed: false`: an unsubscribed query has no observer, so
 * the cache drops it after gcTime (30 min) and the tab comes back to a skeleton
 * instead of the last numbers. A disabled observer keeps the entry alive, the
 * same as the always-mounted tab did before.
 */
const YOU_PAGE_STALE_TIME_MS = 30 * 60 * 1000;

export type YouPageQueryOptions = {
  /** False while the You screen is off screen (see YOU_PAGE_STALE_TIME_MS). Defaults to true. */
  onScreen?: boolean;
};

/** Keep the tick invalidation prefix, but never reuse a pre-migration raw logbook. */
export function useProfileCharts(
  userId: string | undefined,
  input: ProfileSummaryInput,
  options?: YouPageQueryOptions,
) {
  const generation = useAuthGeneration();
  return useQuery<ProfileChartData>({
    queryKey: ['userTicks', userId, 'charts', generation, input],
    queryFn: async ({ signal }) => {
      const response = await getHttpClient().request<GetProfileChartsQueryResponse>({
        document: GET_PROFILE_CHARTS,
        variables: { userId, input },
        signal,
      });
      if (!isAuthCredentialGenerationCurrent(generation)) {
        throw new Error('Profile account changed');
      }
      if (!response.profileSummary.charts) {
        throw new Error('Missing profile charts');
      }
      return response.profileSummary.charts;
    },
    enabled: !!userId && options?.onScreen !== false,
    // Keep the Progress list mounted through a filter change, never across viewers or profiles.
    placeholderData: (previous, query) => {
      if (!userId || !query || query.state.isInvalidated) {
        return undefined;
      }
      return query.queryKey[1] === userId && query.queryKey[3] === generation ? previous : undefined;
    },
    staleTime: YOU_PAGE_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

/**
 * Per-board-type counts for home-board inference. A single aggregate read
 * returns a Record<boardType, count> for O(1) lookups.
 */
export function useUserTickCountsByBoard(userId: string | undefined) {
  return useQuery({
    queryKey: ['userTickCountsByBoard', userId],
    queryFn: async () => {
      const response = await getHttpClient().request<GetUserTickCountsByBoardQueryResponse>(
        GET_USER_TICK_COUNTS_BY_BOARD,
        { userId },
      );
      const counts: Record<string, number> = {};
      for (const row of response.userTickCountsByBoard) {
        counts[row.boardType] = row.count;
      }
      return counts;
    },
    enabled: !!userId,
    staleTime: PROFILE_STALE_TIME_MS,
  });
}

export function useUserProfileStats(userId: string | undefined, options?: YouPageQueryOptions) {
  return useQuery({
    queryKey: ['userProfileStats', userId],
    queryFn: async () => {
      const response = await getHttpClient().request<GetUserProfileStatsQueryResponse>(GET_USER_PROFILE_STATS, {
        userId,
      });
      return response.userProfileStats;
    },
    enabled: !!userId && options?.onScreen !== false,
    staleTime: YOU_PAGE_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

export function useUserClimbPercentile(userId: string | undefined, options?: YouPageQueryOptions) {
  return useQuery({
    queryKey: ['userClimbPercentile', userId],
    queryFn: async () => {
      const response = await getHttpClient().request<GetUserClimbPercentileQueryResponse>(GET_USER_CLIMB_PERCENTILE, {
        userId,
      });
      return response.userClimbPercentile;
    },
    enabled: !!userId && options?.onScreen !== false,
    staleTime: YOU_PAGE_STALE_TIME_MS,
    refetchOnWindowFocus: false,
  });
}

/**
 * What a Logbook feed asks for besides its page. `withSessions` picks the
 * document that also carries each item's session and the page's session
 * summaries (the `logbook-sessions` Logbook); off, the feed sends the document
 * it always did.
 */
type LogbookFeedOptions = { enabled?: boolean; withSessions?: boolean };

/** Paginated logbook (ascents) feed for the Logbook tab. */
export function useUserAscentsFeed(
  userId: string | undefined,
  input?: GetUserAscentsFeedQueryVariables['input'],
  options?: LogbookFeedOptions,
) {
  const withSessions = options?.withSessions === true;
  const request = useSessionArtworkRequest();
  const viewerScope = usePrivacyCredentialScope();
  return useInfiniteQuery({
    queryKey: ['userAscentsFeed', userId, input, withSessions, viewerScope],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      request<LogbookAscentsFeedResponse>(withSessions ? GET_USER_ASCENTS_FEED_WITH_SESSIONS : GET_USER_ASCENTS_FEED, {
        userId,
        // Spread caller input first so the paginator's limit/offset always win.
        input: { ...input, limit: FEED_PAGE_SIZE, offset: pageParam },
      }),
    // Offset from pageParam arithmetic, NOT from summing cached item counts:
    // the optimistic delete strip shrinks cached pages, and a count-derived
    // offset would then re-request (and re-receive) rows the list already has.
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.userAscentsFeed.hasMore ? lastPageParam + FEED_PAGE_SIZE : undefined,
    // Sessions on: a filter, sort or search change keeps the last results up
    // until the new ones land, instead of blanking the list. Same climber only.
    placeholderData: withSessions
      ? (previousData, previousQuery) =>
          previousQuery?.queryKey[1] === userId && previousQuery?.queryKey[4] === viewerScope ? previousData : undefined
      : undefined,
    enabled: !!userId && (options?.enabled ?? true),
  });
}

/**
 * Paginated (climb, day)-grouped logbook feed — the Logbook tab's data source
 * in date-ordered views, where repeats of a climb collapse to one row. Same
 * input as the flat feed (filters share one backend definition); pagination is
 * at GROUP level, so a day's groups can straddle pages exactly like ticks do
 * (the complete-day rule handles both).
 */
export function useUserGroupedAscentsFeed(
  userId: string | undefined,
  input?: GetUserAscentsFeedQueryVariables['input'],
  options?: LogbookFeedOptions,
) {
  const withSessions = options?.withSessions === true;
  const request = useSessionArtworkRequest();
  const viewerScope = usePrivacyCredentialScope();
  return useInfiniteQuery({
    queryKey: ['userGroupedAscentsFeed', userId, input, withSessions, viewerScope],
    initialPageParam: 0 as number | { offset: number; groupItemOffset: number },
    queryFn: ({ pageParam }) =>
      request<LogbookGroupedAscentsFeedResponse>(
        withSessions ? GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS : GET_USER_GROUPED_ASCENTS_FEED,
        {
          userId,
          // Spread caller input first so the paginator's limit/offset always win.
          input: {
            ...input,
            limit: FEED_PAGE_SIZE,
            ...(typeof pageParam === 'number' ? { offset: pageParam } : pageParam),
          },
        },
      ),
    // Same pageParam arithmetic as the flat feed: group-strips must not shift
    // the server offset (see the note on useUserAscentsFeed).
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.userGroupedAscentsFeed.hasMore
        ? (lastPage.userGroupedAscentsFeed.nextGroupPage ??
          (typeof lastPageParam === 'number' ? lastPageParam : lastPageParam.offset) + FEED_PAGE_SIZE)
        : undefined,
    // Sessions on: a filter, sort or search change keeps the last results up
    // until the new ones land, instead of blanking the list. Same climber only.
    placeholderData: withSessions
      ? (previousData, previousQuery) =>
          previousQuery?.queryKey[1] === userId && previousQuery?.queryKey[4] === viewerScope ? previousData : undefined
      : undefined,
    enabled: !!userId && (options?.enabled ?? true),
  });
}

/**
 * Whole-logbook caption matches for the share-beta picker. The backend matches
 * the shared reel's caption against the user's entire logbook of sends/flashes
 * and returns full ascent rows (with board art) for the matched climbs — so a
 * climb older than the recent feed page still gets suggested. Disabled until a
 * non-empty caption is available.
 */
export function useAscentCaptionMatches(userId: string | undefined, caption: string | null | undefined) {
  const trimmedCaption = caption?.trim() ?? '';
  return useQuery({
    queryKey: ['ascentCaptionMatches', userId, trimmedCaption],
    queryFn: async () => {
      const response = await getHttpClient().request<
        GetUserAscentCaptionMatchesQueryResponse,
        GetUserAscentCaptionMatchesQueryVariables
      >(GET_USER_ASCENT_CAPTION_MATCHES, { userId: userId!, caption: trimmedCaption });
      return response.userAscentCaptionMatches;
    },
    enabled: !!userId && trimmedCaption.length > 0,
    staleTime: PROFILE_STALE_TIME_MS,
  });
}

/** Session-grouped activity feed for the Sessions tab (cursor-paginated). */
export function useSessionGroupedFeed(input?: ActivityFeedInput, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['sessionGroupedFeed', input],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      getHttpClient().request<GetSessionGroupedFeedQueryResponse>(GET_SESSION_GROUPED_FEED, {
        input: { limit: FEED_PAGE_SIZE, ...input, cursor: pageParam },
      }),
    getNextPageParam: (lastPage) =>
      lastPage.sessionGroupedFeed.hasMore ? (lastPage.sessionGroupedFeed.cursor ?? undefined) : undefined,
    enabled,
  });
}

/** Itemized home activity feed for people and setters the viewer follows. */
export function useActivityFeed(input?: ActivityFeedInput, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['activityFeed', input],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      getHttpClient().request<GetActivityFeedQueryResponse>(GET_ACTIVITY_FEED, {
        input: { limit: FEED_PAGE_SIZE, ...input, cursor: pageParam },
      }),
    getNextPageParam: (lastPage) =>
      lastPage.activityFeed.hasMore ? (lastPage.activityFeed.cursor ?? undefined) : undefined,
    enabled,
  });
}
