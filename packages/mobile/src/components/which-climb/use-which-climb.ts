import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useUserAscentsFeed } from '../../lib/graphql/hooks/use-you-data';
import type { ReviewCandidate, ReviewMatch } from '../../lib/attempts/match-clips';
import type { AttemptProject } from '../../lib/attempts/types';
import { climbChoices } from '../../lib/which-climb/climb-choices';
import {
  countClimbs,
  foundClimbs,
  suggestedClimbs,
  type BoardResults,
  type WhichClimbItem,
} from '../../lib/which-climb/which-climb-list';
import { isStuck, useBoardSearches } from './use-board-searches';
import { useSearchedBoards } from './use-searched-boards';

/** What the phone worked out about the video by itself. None of it is ever asked of the server. */
export type KnownClimbs = {
  /** What it is on now. */
  current?: AttemptProject | null;
  match?: ReviewMatch;
  /** What the video filmed before this one is on. */
  previous?: AttemptProject | null;
  /** Lit or logged lately, newest first. */
  recent: readonly ReviewCandidate[];
  /** The logbook is still being read, so more can turn up. */
  isMatching: boolean;
};

type Matched = Pick<KnownClimbs, 'match' | 'previous' | 'recent'>;

export type WhichClimbList = {
  items: readonly WhichClimbItem[];
  /**
   * `failed` only when there is nothing at all to choose from because of it, and `no-boards` only when there
   * is nothing to choose from and nothing to search either.
   */
  state: 'loading' | 'failed' | 'no-boards' | 'ready';
  /** There is something to choose from, and more could not come. */
  hasFailed: boolean;
  isLoadingMore: boolean;
  onEndReached: () => void;
  /** While they search: the next page of one board, or of their own logs. */
  onShowMore: (boardKey: string | null) => void;
  onRetry: () => void;
};

/** Pages that one tap on "more" gets at most, when they hold nothing but tries on climbs that are there already. */
const PAGES_PER_TAP = 5;
const NO_LOGS: readonly AscentFeedItem[] = [];
const NO_RESULTS: readonly BoardResults[] = [];

const NO_CANDIDATES: readonly ReviewCandidate[] = [];
const isLit = ({ tickAt }: ReviewCandidate) => tickAt === null;

const itemsOf = (feed: ReturnType<typeof useUserAscentsFeed>['data']) =>
  feed?.pages.flatMap((page) => page.userAscentsFeed.items) ?? [];

/**
 * The climbs a video can go on. Until they search: what the clock, the wall and the video before it point at,
 * then the rest of their logbook. Then: the likeliest of that name, what they logged, and every climb with it on
 * their boards. Tries count as much as sends, because people film their projects.
 */
export function useWhichClimb(known: KnownClimbs, name: string, isOffline: boolean): WhichClimbList {
  const userId = useViewerUserId() ?? undefined;
  const isSearching = name.length > 0;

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
  // Once it has worked that out the rows stay, also when more videos come in and it goes over the logbook again.
  // One of those can have been filmed right before this one, so the climb of the previous video stays as well.
  const [matched, setMatched] = useState<Matched | null>(null);
  const isDone = userId !== undefined && !known.isMatching;
  if (isDone && !(matched && matched.match === known.match && matched.recent === known.recent)) {
    setMatched({ match: known.match, recent: known.recent, previous: matched ? matched.previous : known.previous });
  }
  const { current = null } = known;
  const { match, previous = null, recent } = matched ?? known;
  const isMatching = known.isMatching && !matched;
  const hasNoFeed = !data && isStuck(feed);
  const choices = useMemo(() => {
    // Their logbook has what they logged lately, so those only stand in for it while it can't come.
    const stillToCome = isMatching ? NO_CANDIDATES : recent.filter((candidate) => hasNoFeed || isLit(candidate));
    return climbChoices({ current, match, previous, recent: stillToCome });
  }, [current, match, previous, recent, isMatching, hasNoFeed]);
  // A search that already shows its rows never gets more on top of them. The next one has what came since.
  const [early, setEarly] = useState<{ name: string; choices: typeof choices } | null>(null);
  if (early?.name !== name && (early || (isSearching && isMatching))) {
    setEarly(isSearching && isMatching ? { name, choices } : null);
  }
  const offered = early?.name === name ? early.choices : choices;
  // Never the logbook first and the likeliest climbs after it: the row under a finger would move.
  // Somebody who types a name knows the climb, and doesn't have to wait for what the phone makes of the clock.
  const isHeldBack = userId === undefined || feed.isLoading || (isMatching && !isSearching);
  const items = useMemo(() => {
    const own = isHeldBack ? NO_LOGS : logs;
    return isSearching
      ? foundClimbs(
          name,
          offered,
          { logs: own, hasMore: !isHeldBack && hasNextPage, isLoadingMore: isFetchingNextPage || isGoingOn },
          isHeldBack ? NO_RESULTS : search.results,
        )
      : suggestedClimbs(offered, own);
  }, [isSearching, name, offered, isHeldBack, logs, hasNextPage, isFetchingNextPage, isGoingOn, search.results]);
  const showMoreLogs = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      setTap({ name, climbCount, lastPage: pageCount + PAGES_PER_TAP });
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, name, climbCount, pageCount]);
  const { retry, showMore: showMoreOfBoard } = search;
  const { retry: retryBoards } = roster;
  const isEmpty = items.length === 0;
  const isLoading = isHeldBack || (isSearching && search.isSearching) || roster.isLoading;
  // Without a signal their logbook is nowhere to be found, and a search is over what they downloaded.
  const hasFeedFailed = isStuck(feed) && !(isSearching && isOffline);
  const hasFailed = hasFeedFailed || (isSearching && (search.hasFailed || roster.hasFailed));
  const resolveState = () => {
    if (!isEmpty) {
      return 'ready';
    }
    if (isLoading) {
      return 'loading';
    }
    if (hasFailed) {
      return 'failed';
    }
    return roster.hasNone ? 'no-boards' : 'ready';
  };
  return {
    items,
    state: resolveState(),
    hasFailed: hasFailed && !isEmpty && !isLoading && (isSearching || !isOffline),
    // While they search, more of a board and more of their logs each have a row of their own.
    isLoadingMore: !isEmpty && (isHeldBack || (isSearching ? search.isSearching : isFetchingNextPage)),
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
