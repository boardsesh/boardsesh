import { REQUEST_FOLLOW, type PrivacyRelationship, type PrivacySettings } from '@boardsesh/graphql/operations/privacy';
import { useCallback, useMemo } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  VOTE,
  GET_COMMENTS,
  ADD_COMMENT,
  GET_BULK_VOTE_SUMMARIES,
  GET_PUBLIC_PROFILE,
  GET_FOLLOWERS,
  GET_FOLLOWING,
  SEARCH_USERS,
  type VoteMutationResponse,
  type VoteMutationVariables,
  type GetCommentsQueryResponse,
  type AddCommentMutationResponse,
  type AddCommentMutationVariables,
  type GetBulkVoteSummariesQueryResponse,
  type GetPublicProfileQueryResponse,
  type GetPublicProfileQueryVariables,
  type GetFollowersQueryResponse,
  type GetFollowersQueryVariables,
  type GetFollowingQueryResponse,
  type GetFollowingQueryVariables,
  type SearchUsersQueryResponse,
  type SearchUsersQueryVariables,
  GET_USER_CLIMBS,
  type GetUserClimbsQueryResponse,
  type GetUserClimbsQueryVariables,
} from '@boardsesh/graphql/operations';
import { batchVoteSummaryEntityIds, type SocialEntityType } from '@boardsesh/shared-schema';
import { getHttpClient } from '../client';
import { NOTIFICATION_ACTORS_QUERY_KEY } from '../notification-actors-key';
import { placesOf, wishLike } from '../../climb-videos/one-conversation';
import { videoLikes, type VideoLike } from '../../climb-videos/video-likes';
import { MY_DRAFT_CLIMBS_QUERY_KEY } from '../../my-climbs/my-climbs-drafts';
import { invalidateAuthorQueries, useToggleAuthorFollow } from './use-followed-authors';
import { FRIENDS_BOARDS_QUERY_KEY } from './use-friends-boards';
import { patchTickSocial } from './tick-social-cache';
import {
  BULK_VOTE_SUMMARIES_QUERY_KEY,
  knownVoteSummaries,
  patchVoteSummary,
  type BulkVoteSummaries,
} from './vote-summary-cache';
import { updateUserFollowCaches } from './user-follow-cache';

const SOCIAL_PAGE_SIZE = 30;

/** Public social profile for a user, including follower/following counts. */
export function usePublicProfile(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['publicProfile', userId],
    queryFn: async () => {
      if (!userId) {
        throw new Error('Cannot load a public profile without a user id.');
      }
      const variables: GetPublicProfileQueryVariables = { userId };
      const response = await getHttpClient().request<GetPublicProfileQueryResponse, GetPublicProfileQueryVariables>(
        GET_PUBLIC_PROFILE,
        variables,
      );
      return response.publicProfile;
    },
    enabled: enabled && !!userId,
  });
}

/** Followers for a user profile, paginated by offset. */
export function useFollowers(userId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['followers', userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (!userId) {
        throw new Error('Cannot load followers without a user id.');
      }
      const variables: GetFollowersQueryVariables = {
        input: { userId, limit: SOCIAL_PAGE_SIZE, offset: Number(pageParam) },
      };
      const response = await getHttpClient().request<GetFollowersQueryResponse, GetFollowersQueryVariables>(
        GET_FOLLOWERS,
        variables,
      );
      return response.followers;
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.users.length, 0) : undefined,
    enabled: enabled && !!userId,
  });
}

/** Users a profile follows, paginated by offset. */
export function useFollowing(userId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['following', userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (!userId) {
        throw new Error('Cannot load following without a user id.');
      }
      const variables: GetFollowingQueryVariables = {
        input: { userId, limit: SOCIAL_PAGE_SIZE, offset: Number(pageParam) },
      };
      const response = await getHttpClient().request<GetFollowingQueryResponse, GetFollowingQueryVariables>(
        GET_FOLLOWING,
        variables,
      );
      return response.following;
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.users.length, 0) : undefined,
    enabled: enabled && !!userId,
  });
}

/** Search Boardsesh users by display name. Disabled until the query has 2 chars. */
export function useSearchUsers(query: string, enabled = true) {
  const trimmedQuery = query.trim();

  return useInfiniteQuery({
    queryKey: ['searchUsers', trimmedQuery],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (trimmedQuery.length < 2) {
        throw new Error('Cannot search users with fewer than 2 characters.');
      }
      const variables: SearchUsersQueryVariables = {
        input: { query: trimmedQuery, limit: SOCIAL_PAGE_SIZE, offset: Number(pageParam) },
      };
      const response = await getHttpClient().request<SearchUsersQueryResponse, SearchUsersQueryVariables>(
        SEARCH_USERS,
        variables,
      );
      return response.searchUsers;
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.results.length, 0) : undefined,
    enabled: enabled && trimmedQuery.length >= 2,
  });
}

export function useToggleUserFollow(currentUserId: string | undefined) {
  const queryClient = useQueryClient();
  const authorFollow = useToggleAuthorFollow();

  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ userId, isFollowedByMe }: { userId: string; isFollowedByMe: boolean }) => {
      const privacy = queryClient.getQueryData<PrivacySettings>(['privacySettings', currentUserId]);
      if (privacy?.enabled && !isFollowedByMe) {
        const response = await getHttpClient().request<{ requestFollow: PrivacyRelationship }>(REQUEST_FOLLOW, {
          userId,
        });
        return {
          queued: false,
          requested: true,
          viewerId: currentUserId,
          approved: response.requestFollow.isFollowing,
        };
      }
      return {
        ...(await authorFollow.mutateAsync({ kind: 'user', identifier: userId, follow: !isFollowedByMe })),
        requested: false,
        approved: !isFollowedByMe,
      };
    },
    onSuccess: async ({ queued, requested, viewerId, approved }, variables) => {
      const { readLocalUserId } = await import('../../local-user-id');
      if (!viewerId || (await readLocalUserId()) !== viewerId) {
        return;
      }
      updateUserFollowCaches(queryClient, variables.userId, approved, viewerId);
      void queryClient.invalidateQueries({ queryKey: ['privacyRelationship'] });
      if (requested && approved) {
        // The follow went in as a request, past the author follow that does this.
        invalidateAuthorQueries(queryClient);
      }
      if (queued) {
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['publicProfile', variables.userId] });
      if (currentUserId) {
        void queryClient.invalidateQueries({ queryKey: ['publicProfile', currentUserId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['followers'] });
      void queryClient.invalidateQueries({ queryKey: ['following'] });
      void queryClient.invalidateQueries({ queryKey: ['searchUsers'] });
      void queryClient.invalidateQueries({ queryKey: ['activityFeed'] });
      // The follow-back list behind a "new followers" notification.
      void queryClient.invalidateQueries({ queryKey: [NOTIFICATION_ACTORS_QUERY_KEY] });
      // Friends' boards list the boards of people the viewer and the owner
      // follow both ways, so a follow can add some and an unfollow drops them:
      // the picker shelf and "A friend's board" both sit under this root.
      void queryClient.invalidateQueries({ queryKey: [FRIENDS_BOARDS_QUERY_KEY] });
    },
  });
}

/** Climbs created by a user (across their linked setters), paginated by offset. */
export function useUserClimbs(userId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['userClimbs', userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (!userId) {
        throw new Error('Cannot load user climbs without a user id.');
      }
      const variables: GetUserClimbsQueryVariables = {
        input: { userId, limit: SOCIAL_PAGE_SIZE, offset: Number(pageParam) },
      };
      const response = await getHttpClient().request<GetUserClimbsQueryResponse, GetUserClimbsQueryVariables>(
        GET_USER_CLIMBS,
        variables,
      );
      return response.userClimbs;
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.climbs.length, 0) : undefined,
    enabled: enabled && !!userId,
  });
}

/** One page of the owner's drafts, offset-paginated. Exported for the drafts list's player. */
export async function fetchMyDraftClimbsPage(
  userId: string,
  offset: number,
  limit = SOCIAL_PAGE_SIZE,
  signal?: AbortSignal,
): Promise<GetUserClimbsQueryResponse['userClimbs']> {
  const variables: GetUserClimbsQueryVariables = { input: { userId, visibility: 'DRAFT', limit, offset } };
  const response = await getHttpClient().request<GetUserClimbsQueryResponse, GetUserClimbsQueryVariables>({
    document: GET_USER_CLIMBS,
    variables,
    signal,
  });
  return response.userClimbs;
}

/**
 * The signed-in climber's own drafts from every board, last edited first (My
 * climbs › Drafts). The server answers drafts to their owner only, so `userId`
 * must be the caller's own id.
 */
export function useMyDraftClimbs(userId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...MY_DRAFT_CLIMBS_QUERY_KEY, userId],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      if (!userId) {
        throw new Error('Cannot load drafts without a user id.');
      }
      return fetchMyDraftClimbsPage(userId, Number(pageParam), SOCIAL_PAGE_SIZE, signal);
    },
    getNextPageParam: (lastPage, allPages) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.climbs.length, 0) : undefined,
    enabled: enabled && !!userId,
    // Opening My climbs always asks again. Saving or publishing in the creator
    // does not refresh this key, so a cached page could miss the draft just saved.
    refetchOnMount: 'always',
  });
}

type CastVoteInput = VoteMutationVariables['input'] & {
  /**
   * What the climber meant: true to like, false to take the like back. Kept off
   * the wire. See `castVote`.
   */
  wantVoted?: boolean;
  /** What the heart showed when they tapped. With this the like of a log also shows on its videos. Not sent either. */
  from?: VideoLike;
};

/**
 * The server has no "like" and "unlike": sending the value already on record
 * removes it. So a phone holding a stale vote (liked on another device, or in a
 * list read a minute ago) would send a like and take one away. The answer says
 * where the vote ended up, and when that is not what was asked for, the same
 * request once more puts it right.
 */
async function castVote({ wantVoted, from: _from, ...input }: CastVoteInput) {
  const send = async () => (await getHttpClient().request<VoteMutationResponse>(VOTE, { input })).vote;
  const summary = await send();
  if (wantVoted === undefined || (summary.userVote === 1) === wantVoted) {
    return summary;
  }
  return send();
}

/** A tap on the heart of a log. The one that is lost fails with why, like any other vote. */
async function castLogLike(client: QueryClient, input: CastVoteInput, wantVoted: boolean, from: VideoLike) {
  const { entityType, entityId } = input;
  let answer: VoteMutationResponse['vote'] | null = null;
  let trouble: unknown = new Error('The like was not saved');
  const { isLost } = await wishLike(client, input, wantVoted, from, async (wish) => {
    try {
      answer = await castVote({ ...input, wantVoted: wish });
    } catch (error) {
      trouble = error;
      throw error;
    }
    return { liked: answer.userVote === 1, count: answer.upvotes };
  });
  if (isLost) {
    throw trouble;
  }
  const { liked, count: upvotes } = videoLikes.get(entityId) ?? { liked: wantVoted, count: from.count };
  const downvotes = (answer as VoteMutationResponse['vote'] | null)?.downvotes ?? 0;
  return { entityType, entityId, upvotes, downvotes, voteScore: upvotes - downvotes, userVote: liked ? 1 : 0 };
}

/**
 * Cast a vote on a social entity (e.g. a session). Returns the updated
 * VoteSummary so the caller can reflect the new count/`userVote` locally, and
 * patches any cached bulk-vote-summary lists so recycled / re-scrolled rows
 * (which reset their optimistic state on remount) stay in sync — no feed-wide
 * refetch needed. A log's vote also goes into every climber log list.
 */
export function useVote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CastVoteInput) => {
      const { entityType, wantVoted, from } = input;
      return entityType === 'tick' && wantVoted !== undefined && from
        ? castLogLike(queryClient, input, wantVoted, from)
        : castVote(input);
    },
    onSuccess: (summary, variables) => {
      if (variables.from) {
        return; // Written where it shows already (`wishLike`).
      }
      patchVoteSummary(queryClient, summary);
      if (variables.entityType === 'tick') {
        patchTickSocial(queryClient, variables.entityId, {
          upvotes: summary.upvotes,
          downvotes: summary.downvotes,
          userVote: summary.userVote,
        });
      }
    },
  });
}

type BulkVoteSummaryChunkResult = {
  data: BulkVoteSummaries | undefined;
  refetch: () => Promise<unknown>;
};

/** One ≤100-ID request, cached and retried independently of its siblings. */
function bulkVoteSummaryChunkQuery(entityType: SocialEntityType, chunk: string[], enabled: boolean) {
  return {
    // Sorted so the key is order-independent *within* a chunk (the request
    // itself keeps the caller's order). Chunk boundaries still follow the
    // caller's order, which is what keeps an append-only feed's earlier
    // chunks cached as it pages.
    queryKey: [BULK_VOTE_SUMMARIES_QUERY_KEY, entityType, [...chunk].sort()],
    queryFn: async (): Promise<BulkVoteSummaries> => {
      const response = await getHttpClient().request<GetBulkVoteSummariesQueryResponse>(GET_BULK_VOTE_SUMMARIES, {
        input: { entityType, entityIds: chunk },
      });
      return response.bulkVoteSummaries;
    },
    enabled,
  };
}

/**
 * Accurate vote state (count + `userVote`) for a batch of entities. Chunks
 * internally so callers never need to worry about the backend's 100-ID cap
 * (`BulkVoteSummaryInputSchema`) — a caller handing this an unbounded,
 * paginating list (e.g. a feed) used to blow the cap outright once it passed
 * 100 rows, failing the whole query. A chunk that is loading or has failed
 * contributes what is already known about its entities, and never blanks the
 * ones that did load. `refetch` re-runs every
 * chunk (e.g. for pull-to-refresh).
 *
 * Returns `{ data, refetch }` rather than a `UseQueryResult` — there is no
 * single query behind it to report `isLoading`/`isError` for. A caller that
 * needs per-chunk state should use `useQueries` directly.
 */
export function useBulkVoteSummaries(entityType: SocialEntityType, entityIds: string[], enabled = true) {
  // Chunked once per list change rather than per render. Memoized on the array
  // reference, so a caller that builds its list inline
  // (`ticks.map((tick) => tick.uuid)`) re-chunks every render — harmless,
  // since `useQueries` matches its observers by query hash either way, and the
  // feed screens that hand over the long lists already memoize them.
  const chunks = useMemo(() => batchVoteSummaryEntityIds(entityIds), [entityIds]);
  const queryClient = useQueryClient();
  // Merges the chunks into one list plus their own `refetch` handles.
  //
  // `combine` is what keeps the merged value referentially stable: react-query
  // runs it through `replaceEqualDeep` and hands back the previous value when
  // nothing changed. Without it `.data` would change identity on every render,
  // which churns the Home feed's `summaryMap` and, through FlashList
  // `extraData`, re-invokes `renderItem` for every mounted row. The function
  // itself changes only with the chunks: react-query re-runs it when it does.
  const combineChunks = useCallback(
    (results: BulkVoteSummaryChunkResult[]) => ({
      // A chunk with no answer of its own shows what other chunks have said.
      summaries: results.flatMap(
        (result, index) =>
          result.data ?? (enabled ? knownVoteSummaries(queryClient, entityType, chunks[index] ?? []) : []),
      ),
      // Each `refetch` is bound to its chunk's observer and so is stable across
      // renders, which lets `replaceEqualDeep` keep this array's identity too.
      refetchChunks: results.map((result) => result.refetch),
    }),
    [queryClient, entityType, chunks, enabled],
  );
  const { summaries, refetchChunks } = useQueries({
    queries: chunks.map((chunk) => bulkVoteSummaryChunkQuery(entityType, chunk, enabled)),
    combine: combineChunks,
  });

  // Callers keep this object in `useCallback`/`useMemo` deps (Home's
  // pull-to-refresh handler does), so it only changes when the vote data or
  // the chunk set actually does.
  return useMemo(
    () => ({
      data: summaries,
      refetch: () => Promise.all(refetchChunks.map((refetchChunk) => refetchChunk())),
    }),
    [summaries, refetchChunks],
  );
}

/**
 * One entity's votes as the server has them now, asked for each time this opens.
 * Undefined until that answer is in: an earlier one can be minutes older than
 * the row that was tapped to get here.
 */
export function useFreshVoteSummary(
  entityType: SocialEntityType,
  entityId: string | null,
  enabled: boolean,
): BulkVoteSummaries[number] | undefined {
  const { data, isFetchedAfterMount, isError } = useQuery({
    ...bulkVoteSummaryChunkQuery(entityType, entityId === null ? [] : [entityId], enabled && entityId !== null),
    staleTime: 0,
  });
  return isFetchedAfterMount && !isError ? data?.find((summary) => summary.entityId === entityId) : undefined;
}

/**
 * Comment thread for a social entity. `freshOnOpen` asks again each time it is
 * enabled, whatever is cached: for a thread the climber opens to read, where an
 * answer from minutes ago can be missing the reply they came for.
 */
export function useComments(
  entityType: SocialEntityType,
  entityId: string | undefined,
  enabled = true,
  { freshOnOpen = false }: { freshOnOpen?: boolean } = {},
) {
  return useQuery({
    queryKey: ['comments', entityType, entityId],
    queryFn: async () => {
      const response = await getHttpClient().request<GetCommentsQueryResponse>(GET_COMMENTS, {
        input: { entityType, entityId },
      });
      return response.comments;
    },
    enabled: enabled && !!entityId,
    ...(freshOnOpen ? { staleTime: 0 } : {}),
  });
}

/** Add a comment, refreshing the thread. Whoever sends it counts it as well (`countComments`). */
export function useAddComment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: AddCommentMutationVariables['input']) => {
      const response = await getHttpClient().request<AddCommentMutationResponse>(ADD_COMMENT, { input });
      return response.addComment;
    },
    onSuccess: (_data, variables) => {
      for (const { entityType, entityId } of placesOf(variables)) {
        void queryClient.invalidateQueries({ queryKey: ['comments', entityType, entityId] });
      }
      void queryClient.invalidateQueries({ queryKey: ['activityFeed'] });
      void queryClient.invalidateQueries({ queryKey: ['sessionGroupedFeed'] });
    },
  });
}
