import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  GET_CLIMB_LOGS,
  GET_CLIMB_LOGS_WITHOUT_SOCIAL,
  type ClimbLogsQueryItem,
  type GetClimbLogsQueryResponse,
  type GetClimbLogsQueryVariables,
} from '@boardsesh/graphql/operations';
import type { ClimbLogsInput } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { getHttpClient } from '../client';
import { climbLogsLikeMeQueryKey, climbLogsQueryKey, type ClimbLogsFilters } from '../query-keys';
import { climbLogsSupport, rememberClimbLogsSupport, supportFromClimbLogsError } from './climb-logs-support';

export type ClimbLogsPage = GetClimbLogsQueryResponse['climbLogs'] & {
  /** The server has no `climbLogs`: this page says nothing about who logged the climb. */
  unsupported?: true;
};

const PAGE_SIZE = 20;
/** The most the server ranks for `likeMe`. It hands them back in one answer, with no cursor. */
const LIKE_ME_LIMIT = 50;
const EMPTY_PAGE: ClimbLogsPage = { items: [], cursor: null, hasMore: false };
const UNSUPPORTED_PAGE: ClimbLogsPage = { ...EMPTY_PAGE, unsupported: true };

/**
 * One page of everyone's logs.
 *
 * An older server gets the document it knows: the logs come back without likes,
 * replies, shared sends or a climber count, and the caller shows none of those.
 * A server with no `climbLogs` at all answers with an empty page, marked as such,
 * rather than an error. What the server said is remembered, so the refused document is not sent
 * again on the next climb. Every other failure propagates.
 */
async function requestClimbLogs(input: ClimbLogsInput): Promise<ClimbLogsPage> {
  const support = climbLogsSupport();
  // `likeMe` arrived with the social fields. Without them there is nobody to rank.
  if (support === 'none') {
    return UNSUPPORTED_PAGE;
  }
  if (input.likeMe && support === 'basic') {
    return EMPTY_PAGE;
  }
  try {
    const response = await getHttpClient().request<GetClimbLogsQueryResponse, GetClimbLogsQueryVariables>(
      support === 'social' ? GET_CLIMB_LOGS : GET_CLIMB_LOGS_WITHOUT_SOCIAL,
      { input },
    );
    return response.climbLogs;
  } catch (error) {
    const refusal = supportFromClimbLogsError(error);
    // A refusal of the older document over a field it does not ask for would
    // loop, so only a step down is ever retried.
    if (refusal === null || (refusal === 'basic' && support === 'basic')) {
      throw error;
    }
    rememberClimbLogsSupport(refusal);
    return requestClimbLogs(input);
  }
}

type ClimbLogsArgs = {
  boardName: string;
  climbUuid: string | null;
  /** Only logs at this angle. Left out means every angle. */
  angle?: number;
  withNotes: boolean;
  sendsOnly: boolean;
  /** Signed out, the logs are readable and nothing in them is the viewer's. */
  isAuthenticated: boolean;
  enabled: boolean;
};

/**
 * Whose answer this is. Signed in, a read waits for the account id: it scopes
 * the cache key, so one account's likes never answer for another. Signed out
 * there is no id to wait for.
 */
function useLogsViewer(isAuthenticated: boolean): { viewerId: string | undefined; ready: boolean } {
  const { userId } = useStoredUserId(isAuthenticated);
  const viewerId = isAuthenticated ? userId : undefined;
  return { viewerId, ready: !isAuthenticated || !!viewerId };
}

/**
 * Everyone's logs on one climb, one row per climber, newest first, a page of 20
 * per end-reach. Always everybody: the viewer's own log and the people they
 * follow are in it, and the caller decides what to do with them.
 *
 * Network only, for the same reason as `useFollowingClimbLogs`: other climbers'
 * logs are never synced to the phone, and whether the viewer may see a spray
 * wall's logs is the server's call on every request. Never goes through
 * `offlineAwareRequest`, has no local reader.
 *
 * The filters go to the server, not over the pages on the phone: filtering 20
 * rows down to 3 locally would leave end-reach with a page that adds nothing.
 */
export function useClimbLogs({
  boardName,
  climbUuid,
  angle,
  withNotes,
  sendsOnly,
  isAuthenticated,
  enabled,
}: ClimbLogsArgs) {
  const { viewerId, ready } = useLogsViewer(isAuthenticated);
  const filters: ClimbLogsFilters = { angle, withNotes, sendsOnly };
  return useInfiniteQuery({
    queryKey: climbLogsQueryKey(viewerId, boardName, climbUuid, filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      requestClimbLogs({
        boardType: boardName,
        climbUuid: climbUuid!,
        ...(angle === undefined ? {} : { angle }),
        withNotes,
        sendsOnly,
        latestPerClimber: true,
        limit: PAGE_SIZE,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.cursor ?? undefined) : undefined),
    enabled: enabled && ready && !!climbUuid,
    staleTime: 60_000,
  });
}

/**
 * The climbers on this climb who share the most sends with the viewer, most
 * shared first, at most 50 and in one answer.
 *
 * Its own request, so it can be slow or fail without holding up the list. Never
 * sent signed out (nobody to compare with) or on a spray wall (the server has no
 * ranking there and would only say so).
 */
export function useLikeMeClimbLogs({
  boardName,
  climbUuid,
  angle,
  withNotes,
  sendsOnly,
  isAuthenticated,
  enabled,
}: ClimbLogsArgs) {
  const { viewerId } = useLogsViewer(isAuthenticated);
  return useQuery({
    queryKey: climbLogsLikeMeQueryKey(viewerId, boardName, climbUuid, { angle, withNotes, sendsOnly }),
    queryFn: () =>
      requestClimbLogs({
        boardType: boardName,
        climbUuid: climbUuid!,
        ...(angle === undefined ? {} : { angle }),
        withNotes,
        sendsOnly,
        latestPerClimber: true,
        likeMe: true,
        limit: LIKE_ME_LIMIT,
      }),
    enabled: enabled && isAuthenticated && !!viewerId && !!climbUuid && boardName !== 'spray',
    // The ranking is computed on the server per climber and board, and moves
    // slowly. Likes and replies on these rows are patched in place.
    staleTime: 5 * 60_000,
  });
}

/**
 * Every loaded page as one array, in server order. A log is kept once: a
 * climber who logs between two requests can shift the pages under the cursor.
 */
export function flattenClimbLogPages(pages: readonly ClimbLogsPage[] | undefined): ClimbLogsQueryItem[] {
  const seen = new Set<string>();
  const logs: ClimbLogsQueryItem[] = [];
  for (const page of pages ?? []) {
    for (const log of page.items) {
      if (seen.has(log.uuid)) {
        continue;
      }
      seen.add(log.uuid);
      logs.push(log);
    }
  }
  return logs;
}
