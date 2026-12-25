import { useCallback, useEffect, useMemo, useState } from 'react';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useUserAscentsFeed } from '../../lib/graphql/hooks/use-you-data';
import {
  closestLog,
  countClimbs,
  foundClimbs,
  NEAR_MS,
  suggestedClimbs,
  type WhichClimbItem,
} from '../../lib/share-video/which-climb-list';
import { isStuck, useBoardSearches } from './use-board-searches';
import { useSearchedBoards } from './use-searched-boards';

export type WhichClimbList = {
  items: readonly WhichClimbItem[];
  /**
   * `failed` only when there is nothing at all to choose from because of it, and `no-boards` only when there
   * is nothing to choose from and nothing to search either.
   */
  state: 'loading' | 'failed' | 'no-boards' | 'ready';
  isLoadingMore: boolean;
  onEndReached: () => void;
  /** While they search: the next page of one board, or of their own logs. */
  onShowMore: (boardKey: string | null) => void;
  onRetry: () => void;
};

/** Pages that one tap on "more" gets at most, when they hold nothing but tries on climbs that are there already. */
const PAGES_PER_TAP = 5;
const NOTHING_YET: readonly WhichClimbItem[] = [];

const itemsOf = (feed: ReturnType<typeof useUserAscentsFeed>['data']) =>
  feed?.pages.flatMap((page) => page.userAscentsFeed.items) ?? [];

/** What the climber logged around the moment it was filmed: the first page after it, and the first before it. */
function useClosestLog(userId: string | undefined, filmedMs: number | null) {
  const [after, before] = useMemo(() => {
    const at = (moment: number) => new Date(moment).toISOString();
    const moment = filmedMs ?? 0;
    return [
      { statusMode: 'both', sortBy: 'date', sortOrder: 'asc', fromDate: at(moment), toDate: at(moment + NEAR_MS) },
      { statusMode: 'both', sortBy: 'date', sortOrder: 'desc', fromDate: at(moment - NEAR_MS), toDate: at(moment) },
    ] as const;
  }, [filmedMs]);
  const enabled = filmedMs !== null;
  const { data: next, isLoading: isLoadingNext } = useUserAscentsFeed(userId, after, { enabled });
  const { data: previous, isLoading: isLoadingPrevious } = useUserAscentsFeed(userId, before, { enabled });
  const closest = useMemo(
    () => (filmedMs === null ? null : closestLog([...itemsOf(next), ...itemsOf(previous)], filmedMs)),
    [filmedMs, next, previous],
  );
  return { closest, isLoading: isLoadingNext || isLoadingPrevious };
}

/**
 * The climbs a video can go on. Until they search: the one logged closest to when it was filmed, then the rest
 * of their logbook. Then: what they logged with that name, and every climb with it on their boards. Tries count
 * as much as sends, because people film their projects.
 */
export function useWhichClimb(filmedMs: number | null, name: string, isOffline: boolean): WhichClimbList {
  const userId = useViewerUserId() ?? undefined;
  const isSearching = name.length > 0;

  const { closest, isLoading: isMatching } = useClosestLog(userId, filmedMs);
  const input = useMemo(
    () => (isSearching ? ({ statusMode: 'both', climbName: name } as const) : ({ statusMode: 'both' } as const)),
    [isSearching, name],
  );
  const feed = useUserAscentsFeed(userId, input);
  const roster = useSearchedBoards(isOffline);
  const search = useBoardSearches(roster.boards, name);

  const { data, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch } = feed;
  const logs = useMemo(() => itemsOf(data), [data]);
  // Twenty more tries on one climb add no row, and a tap has to bring one. So it goes on until there is.
  const climbCount = useMemo(() => countClimbs(logs), [logs]);
  const pageCount = data?.pages.length ?? 0;
  const [tap, setTap] = useState<{ name: string; climbCount: number; lastPage: number } | null>(null);
  const isGoingOn =
    isSearching &&
    hasNextPage &&
    !isFetchNextPageError &&
    tap?.name === name &&
    tap.climbCount === climbCount &&
    pageCount < tap.lastPage;
  useEffect(() => {
    if (isGoingOn && !isFetching) {
      // The page that the tap asked for can be on its way without this having heard of it. Leave that one be.
      void fetchNextPage({ cancelRefetch: false });
    }
    // Each page counts, because a fast one can come without a render that was still waiting for it.
  }, [isGoingOn, isFetching, pageCount, fetchNextPage]);
  const items = useMemo(
    () =>
      isSearching
        ? foundClimbs({ logs, hasMore: hasNextPage, isLoadingMore: isFetchingNextPage || isGoingOn }, search.results)
        : suggestedClimbs(closest, logs),
    [isSearching, logs, hasNextPage, isFetchingNextPage, isGoingOn, search.results, closest],
  );
  const showMoreLogs = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      setTap({ name, climbCount, lastPage: pageCount + PAGES_PER_TAP });
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, name, climbCount, pageCount]);
  const { retry, showMore: showMoreOfBoard } = search;
  const { retry: retryBoards } = roster;
  const isEmpty = items.length === 0;
  // Never the match without the rest, or the rest first: the row under a finger would move.
  const isLoading =
    userId === undefined ||
    feed.isLoading ||
    (isSearching ? search.isSearching && isEmpty : isMatching) ||
    (isEmpty && roster.isLoading);
  const resolveState = () => {
    if (isLoading) {
      return 'loading';
    }
    if (!isEmpty) {
      return 'ready';
    }
    // Without a signal their logbook is nowhere to be found, and a search is over what they downloaded.
    const hasFeedFailed = isStuck(feed) && !(isSearching && isOffline);
    if (hasFeedFailed || (isSearching && (search.hasFailed || roster.hasFailed))) {
      return 'failed';
    }
    return roster.hasNone ? 'no-boards' : 'ready';
  };
  return {
    items: isLoading ? NOTHING_YET : items,
    state: resolveState(),
    // While they search, more of a board and more of their logs each have a row of their own.
    isLoadingMore: !isSearching && isFetchingNextPage,
    onEndReached: useCallback(() => {
      if (!isSearching) {
        showMoreLogs();
      }
    }, [isSearching, showMoreLogs]),
    onShowMore: useCallback(
      (boardKey: string | null) => (boardKey === null ? showMoreLogs() : showMoreOfBoard(boardKey)),
      [showMoreLogs, showMoreOfBoard],
    ),
    onRetry: useCallback(() => {
      void refetch();
      retry();
      retryBoards();
    }, [refetch, retry, retryBoards]),
  };
}
