// The Logbook's data: which of the two feeds runs for the committed filters,
// sort and name, the list rows built from its pages, and paging for the list
// and for a swipe track that walks past the loaded rows.

import {
  shouldShowLogbookDividers,
  toAscentFeedInput,
  type LogbookFilterState,
  type LogbookSortState,
} from '@boardsesh/logbook';
import { useCallback, useMemo, useRef } from 'react';
import { useEndReachedWhileFocused } from '../../hooks/use-end-reached-while-focused';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useUserAscentsFeed, useUserGroupedAscentsFeed } from '../../lib/graphql/hooks';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { useRefreshLogExtras } from '../climb-videos/use-log-extras';
import { usePendingLogbookDeletes } from '../../providers/logbook-delete-provider';
import { useLogbookViewOptions } from '../../lib/logbook-view-options';
import { countLogbookFilters } from './logbook-capsules';
import { buildLogbookRows, logbookEntries, type LogbookRowsInput } from './logbook-list-rows';

export type UseLogbookFeedOptions = {
  userId: string | undefined;
  filters: LogbookFilterState;
  sort: LogbookSortState;
  /** The committed climb-name term. */
  name: string;
  /** The calendar day (`useToday`), so rolling date windows move with it. */
  today: Date;
  /** False until persisted prefs load: the feed then fetches once, with them. */
  hydrated: boolean;
  /**
   * This surface can draw session headers (the Logbook screen). They show only
   * with `logbook-sessions` on and `logbook-grouping-kill` off; otherwise the
   * day dividers, unchanged.
   */
  sessionHeaders?: boolean;
};

const NO_SESSION_ID_PAGES: readonly (readonly string[])[] = [];

export function useLogbookFeed({
  userId,
  filters,
  sort,
  name,
  today,
  hydrated,
  sessionHeaders = false,
}: UseLogbookFeedOptions) {
  // The query input is rebuilt only when the committed filters/sort/name or the
  // calendar day change, so the React Query key (and the FlashList data
  // identity downstream) is stable between unrelated re-renders.
  const feedInput = useMemo(() => {
    return toAscentFeedInput({ filters, sort, name, now: today });
  }, [filters, sort, name, today]);

  // Gate on `hydrated` so the feed fetches once with the restored prefs rather
  // than once with defaults then again after persistence loads.
  // Date-DESC views use the GROUPED feed (same climb + same day collapses to
  // one row; the backend shares filter semantics with the flat feed). The
  // grouped resolver orders by latest activity DESC only, so a custom date-ASC
  // sort keeps the flat feed (with dividers); grade/custom non-date sorts keep
  // the flat feed without dividers. Exactly one feed is enabled at a time.
  const showDividers = shouldShowLogbookDividers(feedInput);
  // Emergency kill switch (absent flag = grouping on): flipping the PostHog
  // flag true reverts every device to the flat feed on next flag refresh, no
  // OTA needed, if the client-side re-bucketing misbehaves in production.
  const groupingKilled = useFeatureFlag('logbook-grouping-kill') === true;
  const sessionsFlag = useFeatureFlag('logbook-sessions') === true;
  // Session parents (epic #8761). Either flag returns the day dividers with no
  // OTA: `logbook-sessions` off, or the grouping kill switch on.
  const sessionMode = sessionHeaders && sessionsFlag && !groupingKilled;
  const [viewOptions] = useLogbookViewOptions();
  // "Combine repeats" is a View option only with sessions on; the day dividers keep it always on.
  const combineRepeats = !sessionMode || viewOptions.combineRepeats;
  const groupedMode =
    !groupingKilled &&
    combineRepeats &&
    (feedInput.sortBy === 'recent' || (feedInput.sortBy === 'date' && feedInput.sortOrder !== 'asc'));
  const flatFeed = useUserAscentsFeed(userId, feedInput, {
    enabled: hydrated && !groupedMode,
    withSessions: sessionMode,
  });
  const groupedFeed = useUserGroupedAscentsFeed(userId, feedInput, {
    enabled: hydrated && groupedMode,
    withSessions: sessionMode,
  });
  // Control-surface alias (status flags, pagination); data is read per-mode in
  // the rows memo below where the types differ.
  const feed = groupedMode ? groupedFeed : flatFeed;
  // An offline fetch pauses rather than erroring under `networkMode:
  // 'offlineFirst'`, so it lands in neither the isError nor the loaded branch
  // of the list — without this it spins forever.
  const offline = useOfflineQueryState(feed);

  // The sheet's subtitle: the flat feed's own total of entries. The date feed
  // has none to show: its total counts the server's (climb, day) groups, and
  // the list regroups them here by local day, angle and mirror, so the number
  // would not match the rows.
  const matchCount = groupedMode ? null : (flatFeed.data?.pages[0]?.userAscentsFeed.totalCount ?? null);

  // Day dividers render only on a date-ordered feed (the Latest preset or a
  // custom date sort) — keyed off the EFFECTIVE feedInput, so a stale
  // persisted custom sort can't suppress them wrongly. A climb-name search
  // keeps them: it filters, the
  // result is still a timeline. Both paths dedupe by uuid — offset pagination
  // can repeat a row across page boundaries (swipe-delete shifts offsets), and
  // duplicate FlashList keys throw. Memoised so the FlashList `data` identity
  // is stable between unrelated re-renders.
  const hiddenTickUuids = usePendingLogbookDeletes();
  // Only the session rows read these; held constant otherwise so a filter tap
  // keeps the day-divider rows' identity until its results are back.
  const narrowed = sessionMode && countLogbookFilters(filters, name) > 0;
  const sortOrder = sessionMode && feedInput.sortOrder === 'asc' ? 'asc' : 'desc';
  const listRowsInput = useMemo<Omit<LogbookRowsInput, 'groupedPages' | 'flatPages'>>(
    () => ({
      groupedMode,
      showDividers,
      sessionMode,
      narrowed,
      sortOrder,
      groupedHasMore: groupedFeed.hasNextPage ?? false,
      flatHasMore: flatFeed.hasNextPage ?? false,
      hiddenTickUuids,
    }),
    [
      groupedMode,
      showDividers,
      sessionMode,
      narrowed,
      sortOrder,
      groupedFeed.hasNextPage,
      flatFeed.hasNextPage,
      hiddenTickUuids,
    ],
  );
  const listRows = useMemo(
    () =>
      buildLogbookRows({
        ...listRowsInput,
        groupedPages: groupedFeed.data?.pages,
        flatPages: flatFeed.data?.pages,
      }),
    [listRowsInput, groupedFeed.data, flatFeed.data],
  );

  // A swipe track walks the rows on screen, in their order, and pages on
  // through the feed (issue #6665): each page rebuilds the rows the way the
  // screen does and hands back the entries.
  const listRowsInputRef = useRef(listRowsInput);
  listRowsInputRef.current = listRowsInput;
  const fetchNextGroupedPage = groupedFeed.fetchNextPage;
  const fetchNextFlatPage = flatFeed.fetchNextPage;
  const loadMoreEntries = useCallback(async () => {
    const input = listRowsInputRef.current;
    if (input.groupedMode) {
      const result = await fetchNextGroupedPage({ cancelRefetch: false });
      if (result.isError) {
        throw result.error;
      }
      const hasMore = result.hasNextPage ?? false;
      return {
        rows: logbookEntries(
          buildLogbookRows({
            ...input,
            groupedPages: result.data?.pages,
            flatPages: undefined,
            groupedHasMore: hasMore,
          }),
        ),
        hasMore,
      };
    }
    const result = await fetchNextFlatPage({ cancelRefetch: false });
    if (result.isError) {
      throw result.error;
    }
    const hasMore = result.hasNextPage ?? false;
    return {
      rows: logbookEntries(
        buildLogbookRows({ ...input, flatPages: result.data?.pages, groupedPages: undefined, flatHasMore: hasMore }),
      ),
      hasMore,
    };
  }, [fetchNextGroupedPage, fetchNextFlatPage]);
  const entryRows = useMemo(() => logbookEntries(listRows), [listRows]);
  // Each loaded page's session ids, for the batched workout headlines.
  const sessionIdPages = useMemo(() => {
    if (!sessionMode) {
      return NO_SESSION_ID_PAGES;
    }
    const pages = groupedMode
      ? groupedFeed.data?.pages.map((page) => page.userGroupedAscentsFeed.sessions)
      : flatFeed.data?.pages.map((page) => page.userAscentsFeed.sessions);
    return pages?.map((sessions) => (sessions ?? []).map((session) => session.sessionId)) ?? NO_SESSION_ID_PAGES;
  }, [sessionMode, groupedMode, groupedFeed.data, flatFeed.data]);
  // Which list is on screen (feed, filters and sort): a track built under one
  // key stops paging once the screen shows another.
  const listKey = useMemo(() => `${groupedMode}|${JSON.stringify(feedInput)}`, [groupedMode, feedInput]);

  // Not while the last results stand in for a new filter's (sessions on): the
  // next page would continue a list that is about to be replaced.
  const handleEndReached = useEndReachedWhileFocused(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage && !feed.isPlaceholderData) {
      void feed.fetchNextPage();
    }
  });

  const handleRetry = useCallback(() => {
    void feed.refetch();
  }, [feed.refetch]);

  const refreshExtras = useRefreshLogExtras();
  const handleRefresh = useCallback(() => {
    void feed.refetch();
    refreshExtras();
  }, [feed.refetch, refreshExtras]);

  return {
    /** The running feed's status flags and paging (data differs per feed; read the rows). */
    feed,
    requiresSignIn: groupedMode
      ? groupedFeed.data?.pages.at(-1)?.userGroupedAscentsFeed.requiresSignIn
      : flatFeed.data?.pages.at(-1)?.userAscentsFeed.requiresSignIn,
    offline,
    /** The flat feed's entry total for the sheet; null on the date feed, whose total counts groups. */
    matchCount,
    listRows,
    /** Session headers are on (`logbook-sessions`, this surface, and no kill switch). */
    sessionMode,
    /** A filter or search is on. */
    narrowed,
    viewOptions,
    sessionIdPages,
    /** The ticks the rows show, in order: a swipe track's rows. */
    entryRows,
    loadMoreEntries,
    listKey,
    handleEndReached,
    handleRetry,
    handleRefresh,
  };
}

export type LogbookFeed = ReturnType<typeof useLogbookFeed>;
