import { useInfiniteQuery, useQuery, type Query } from '@tanstack/react-query';
import {
  GET_CLIMB_LOGS,
  type ClimbLogsQueryItem,
  type GetClimbLogsQueryResponse,
  type GetClimbLogsQueryVariables,
} from '@boardsesh/graphql/operations';
import { useBoardAdapter } from '@boardsesh/board-react';
import type { ClimbLogsInput } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { getHttpClient } from '../client';
import { climbLogsPreviewQueryKey, climbLogsQueryKey } from '../query-keys';

type ClimbLogsPage = GetClimbLogsQueryResponse['climbLogs'];

const PAGE_SIZE = 20;
/**
 * A few more than the card shows, so dropping the viewer's own row (the server
 * already does, this is the belt to its braces) still leaves a full card.
 */
const PREVIEW_SIZE = 6;
const EMPTY_PAGE: ClimbLogsPage = { items: [], cursor: null, hasMore: false };

// Reuse a short visit's viewer-scoped results. Spray access is rechecked on each visit.
export function climbLogsStaleTime(boardName: string) {
  return boardName === 'spray' ? 0 : 30_000;
}

// React Query counts a closed sheet as an observer. Only an active
// drawer or card can share its read with another component on this visit.
export function firstClimbLogsReader({ observers }: Pick<Query, 'observers'>) {
  return observers.filter((reader) => reader.options.enabled !== false).length <= 1;
}

// The 2.9 drawer renders query.data directly. On spray walls React Query
// keeps the last visit's rows even during a refetch and after a denial.
// Only a next-page request can keep rows from the current authorized visit.
export function visibleClimbLogs<
  T extends {
    fetchStatus: string;
    isError: boolean;
    isFetchingNextPage?: boolean;
  },
>(boardName: string, enabled: boolean, query: T) {
  if (
    boardName !== 'spray' ||
    (enabled && !query.isError && (query.fetchStatus === 'idle' || query.isFetchingNextPage))
  ) {
    return query;
  }
  return {
    ...query,
    data: undefined,
    isSuccess: false,
    hasNextPage: false,
    isLoading: enabled && query.fetchStatus === 'fetching',
  };
}

// A stored ID can outlive a session. A guest must not subscribe to the
// previous account's cached rows, even when a caller disables the request.
export function useClimbLogsViewer() {
  const { isAuthenticated } = useBoardAdapter();
  const { userId } = useStoredUserId(isAuthenticated);
  return isAuthenticated ? userId : undefined;
}

/**
 * True when the server does not know `climbLogs` at all: this build reached a
 * backend from before the resolver shipped. GraphQL rejects the whole document
 * in validation, so the message names the field.
 */
function isUnknownClimbLogsField(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return /Cannot query field "climbLogs"|Unknown type "ClimbLogsInput"/.test(error.message);
}

/**
 * One page of relevant logs. An older server answers with an empty page
 * rather than an error: the section is extra, and the list above it still
 * works. Every other failure propagates.
 */
async function requestClimbLogs(input: ClimbLogsInput): Promise<ClimbLogsPage> {
  try {
    const response = await getHttpClient().request<GetClimbLogsQueryResponse, GetClimbLogsQueryVariables>(
      GET_CLIMB_LOGS,
      { input },
    );
    return response.climbLogs;
  } catch (error) {
    if (isUnknownClimbLogsField(error)) {
      return EMPTY_PAGE;
    }
    throw error;
  }
}

/**
 * Other climbers' relevant logs on one climb, one row per climber, newest first, a page of 20
 * per end-reach.
 *
 * Network only, for the same reason as `useFollowingClimbLogs`: other climbers'
 * logs are never synced to the phone, and whether the viewer may see a spray
 * wall's logs is the server's call on every request. Never goes through
 * `offlineAwareRequest`, has no local reader.
 *
 * The filters go to the server, not over the pages on the phone: filtering 20
 * rows down to 3 locally would leave end-reach with a page that adds nothing.
 *
 * Wait for the signed-in viewer's ID here and in the preview. It scopes
 * the cache key so one account's rows never answer for another.
 */
export function useClimbLogs({
  boardName,
  climbUuid,
  angle,
  withNotes,
  sendsOnly,
  excludeFollowed,
  enabled,
}: {
  boardName: string;
  climbUuid: string | null;
  /** Only logs at this angle. Left out means every angle. */
  angle?: number;
  withNotes: boolean;
  sendsOnly: boolean;
  /** Leave out the viewer's own logs and the people they follow. */
  excludeFollowed: boolean;
  enabled: boolean;
}) {
  const viewerId = useClimbLogsViewer();
  const query = useInfiniteQuery({
    queryKey: climbLogsQueryKey(viewerId, boardName, climbUuid, { angle, withNotes, sendsOnly, excludeFollowed }),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      requestClimbLogs({
        boardType: boardName,
        climbUuid: climbUuid!,
        ...(angle === undefined ? {} : { angle }),
        withNotes,
        sendsOnly,
        excludeFollowed,
        latestPerClimber: true,
        limit: PAGE_SIZE,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.cursor ?? undefined) : undefined),
    enabled: enabled && !!viewerId && !!climbUuid,
    staleTime: climbLogsStaleTime(boardName),
  });
  return visibleClimbLogs(boardName, query.isEnabled, query);
}

/**
 * The newest qualifying logs from other climbers, across all angles.
 * The card shows these when nobody followed has logged the climb.
 */
export function useClimbLogsPreview({
  boardName,
  climbUuid,
  enabled,
}: {
  boardName: string;
  climbUuid: string | null;
  enabled: boolean;
}) {
  const viewerId = useClimbLogsViewer();
  const query = useQuery({
    queryKey: climbLogsPreviewQueryKey(viewerId, boardName, climbUuid),
    queryFn: () =>
      requestClimbLogs({
        boardType: boardName,
        climbUuid: climbUuid!,
        excludeFollowed: true,
        latestPerClimber: true,
        limit: PREVIEW_SIZE,
      }),
    select: (page) => page.items,
    enabled: enabled && !!viewerId && !!climbUuid,
    staleTime: climbLogsStaleTime(boardName),
    // The drawer preloads this query. Avoid a second spray request when the card joins it.
    refetchOnMount: firstClimbLogsReader,
  });
  return visibleClimbLogs(boardName, query.isEnabled, query);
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
