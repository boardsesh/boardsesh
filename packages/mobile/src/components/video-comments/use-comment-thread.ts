import { useCallback, useMemo, useState } from 'react';
import { useInfiniteQuery, useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { repliesKey, threadKey } from '../../lib/comments/comment-cache';
import { readComments, type CommentedOn, type CommentPage } from '../../lib/comments/comment-requests';
import { useGoneComments } from '../../lib/comments/gone-comments';
import { threadRows, type Replies } from './thread-rows';

const PAGE = 20;
/** All the server gives at once. Of a longer row of replies the newest are here. */
const MOST_REPLIES = 100;
const NOTHING_OPEN: ReadonlySet<string> = new Set();

const whatIsHere = (results: UseQueryResult<CommentPage>[]): { replies: Replies[]; isAskingReplies: boolean } => ({
  replies: results.map(({ data, isError }) => ({ comments: data?.comments, hasFailed: isError })),
  isAskingReplies: results.some(({ isFetching }) => isFetching),
});

export type ThreadStatus = 'loading' | 'failed' | 'offline' | 'ready';

const repliesTo = (on: CommentedOn, uuid: string) => ({
  queryKey: repliesKey(on, uuid),
  queryFn: () => readComments(on, uuid, MOST_REPLIES, 0),
  staleTime: 0,
});

/** The comments on one thing in pages, with the replies that they opened. Asks nothing while it is not `enabled`. */
export function useCommentThread(on: CommentedOn, enabled = true) {
  const client = useQueryClient();
  const gone = useGoneComments();
  const thread = useInfiniteQuery({
    queryKey: threadKey(on),
    queryFn: ({ pageParam }) => readComments(on, null, PAGE, pageParam),
    initialPageParam: 0,
    getNextPageParam: ({ hasMore }, pages) =>
      hasMore ? pages.reduce((sum, { comments }) => sum + comments.length, 0) : undefined,
    // Somebody who opens the comments wants the ones from just now.
    staleTime: 0,
    enabled,
  });
  const { data, isError, isPending, isPaused, isFetching, hasNextPage, isFetchingNextPage, fetchNextPage, refetch } =
    thread;
  // With the thread they are in: a sheet goes from one to the next.
  const [open, setOpen] = useState({ on, uuids: NOTHING_OPEN });
  const isOpenHere = open.on.entityType === on.entityType && open.on.entityId === on.entityId;
  const openUuids = isOpenHere ? open.uuids : NOTHING_OPEN;
  const change = useCallback(
    (next: (uuids: ReadonlySet<string>) => ReadonlySet<string>) =>
      setOpen((now) => ({
        on,
        uuids: next(now.on.entityType === on.entityType && now.on.entityId === on.entityId ? now.uuids : NOTHING_OPEN),
      })),
    [on],
  );
  const opened = useMemo(() => (enabled ? [...openUuids] : []), [enabled, openUuids]);
  const { replies, isAskingReplies } = useQueries({
    queries: opened.map((uuid) => repliesTo(on, uuid)),
    combine: whatIsHere,
  });
  const rows = useMemo(
    () =>
      threadRows(
        data?.pages.flatMap(({ comments }) => comments) ?? [],
        new Map(opened.map((uuid, index) => [uuid, replies[index]])),
        gone,
      ),
    [data, opened, replies, gone],
  );
  const openReplies = useCallback((uuid: string) => change((now) => new Set([...now, uuid])), [change]);
  /** Opens them, closes them, and asks again for ones that did not come. */
  const toggleReplies = useCallback(
    (uuid: string, hasFailed: boolean) => {
      if (hasFailed) {
        void client.refetchQueries({ queryKey: repliesKey(on, uuid) });
        return;
      }
      change((now) => new Set(now.has(uuid) ? [...now].filter((each) => each !== uuid) : [...now, uuid]));
    },
    [client, on, change],
  );
  const status = (): ThreadStatus => {
    if (data) {
      return 'ready';
    }
    if (isPending && isPaused) {
      return 'offline';
    }
    return isError ? 'failed' : 'loading';
  };
  return {
    rows,
    status: status(),
    hasMore: hasNextPage,
    isLoadingMore: isFetchingNextPage,
    /** Comments or replies are on their way, also ones that are here already. */
    isAsking: isFetching || isAskingReplies,
    /** The last request for comments didn't get any. The ones from before stay. */
    hasFailed: isError,
    loadMore: useCallback(() => void fetchNextPage(), [fetchNextPage]),
    tryAgain: useCallback(() => void refetch(), [refetch]),
    openReplies,
    /** So the phone knows what is there before they add to it (`lost-answer.ts`). They stay closed. */
    loadReplies: useCallback((uuid: string) => void client.prefetchQuery(repliesTo(on, uuid)), [client, on]),
    toggleReplies,
  };
}
