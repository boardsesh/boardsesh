import { useCallback, useMemo } from 'react';
import { flattenClimbLogPages, useClimbLogs, useLikeMeClimbLogs } from '../../../lib/graphql/hooks/use-climb-logs';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useOfflineQueryState, type OfflineQueryState } from '../../../hooks/use-offline-query-state';
import {
  buildEveryoneItems,
  indexSharedSends,
  type ClimberLog,
  type EveryoneFilters,
  type EveryoneListItem,
} from './climber-log-model';
import { useFollowedUserIds } from './use-followed-user-ids';

const NO_LOGS: readonly ClimberLog[] = [];

export type EveryoneLogs = {
  items: EveryoneListItem[];
  offline: OfflineQueryState;
  /** A request for the rows that come next is on its way. */
  busy: boolean;
  /** That request failed and waits for the retry button. */
  failed: boolean;
  /** There is more to ask for. */
  hasMore: boolean;
  /** Every row there is has loaded. */
  exhausted: boolean;
  /** Asks for one more page. */
  loadMore: () => void;
  retry: () => void;
  /** The snapshot of who the viewer follows has been read. */
  followsKnown: boolean;
};

/**
 * Everybody's logs on one climb, as the Everyone list shows them.
 *
 * Two paged reads, one after the other: logs with a note, then all of them, with
 * the climbers already listed left out. The second starts once the first has no
 * more pages, so a scroll never costs more than one page. "Like you" swaps both
 * for the ranked read, which is one answer of at most 50 climbers.
 */
export function useEveryoneLogs({
  boardName,
  climbUuid,
  angle,
  filters,
  isAuthenticated,
  visible,
  columns,
  hasVideo,
}: {
  boardName: string;
  climbUuid: string | null;
  angle: number;
  filters: EveryoneFilters;
  isAuthenticated: boolean;
  visible: boolean;
  columns: 1 | 2;
  /** A log with a video gets a row of its own, note or not. */
  hasVideo?: (log: ClimberLog) => boolean;
}): EveryoneLogs {
  const { userId } = useStoredUserId(isAuthenticated);
  const viewerId = isAuthenticated ? userId : undefined;
  const { likeYou, withNotes, atAngle, sendsOnly } = filters;
  const reading = { boardName, climbUuid, angle: atAngle ? angle : undefined, sendsOnly, isAuthenticated };

  const noted = useClimbLogs({ ...reading, withNotes: true, enabled: visible && !likeYou });
  const notesDone = noted.isSuccess && !noted.hasNextPage;
  const wantsOthers = !likeYou && !withNotes && notesDone;
  const all = useClimbLogs({ ...reading, withNotes: false, enabled: visible && wantsOthers });

  const notedLikeYou = useLikeMeClimbLogs({ ...reading, withNotes: true, enabled: visible && likeYou });
  const allLikeYou = useLikeMeClimbLogs({ ...reading, withNotes: false, enabled: visible && likeYou && !withNotes });
  // The marks on every row, whatever the chips: the answer the card already has.
  const sharedSends = useLikeMeClimbLogs({
    boardName,
    climbUuid,
    withNotes: false,
    sendsOnly: false,
    isAuthenticated,
    enabled: visible,
  });
  const { userIds: followedUserIds, known: followsKnown } = useFollowedUserIds(isAuthenticated && visible);

  const offline = useOfflineQueryState(likeYou ? notedLikeYou : noted);
  // Who may see a spray wall's logs is decided on every request, so rows from an
  // earlier one are not shown when nobody can be asked.
  const withheld = offline.isOffline && boardName === 'spray';

  const notedPages = noted.data?.pages;
  const allPages = all.data?.pages;
  const notedLikeYouLogs = notedLikeYou.data?.items;
  const allLikeYouLogs = allLikeYou.data?.items;
  const sharedSendsLogs = sharedSends.data?.items;
  const items = useMemo(() => {
    if (withheld) {
      return [];
    }
    const resolveOthers = (): readonly ClimberLog[] => {
      if (withNotes) {
        return NO_LOGS;
      }
      if (likeYou) {
        // Held until the notes are in: a climber with one would otherwise sit
        // among the rest and then jump.
        return notedLikeYouLogs ? (allLikeYouLogs ?? NO_LOGS) : NO_LOGS;
      }
      return wantsOthers ? flattenClimbLogPages(allPages) : NO_LOGS;
    };
    return buildEveryoneItems({
      noted: likeYou ? (notedLikeYouLogs ?? NO_LOGS) : flattenClimbLogPages(notedPages),
      others: resolveOthers(),
      viewerId,
      columns,
      hasVideo,
      context: { boardName, followedUserIds, sharedSendsByUser: indexSharedSends(sharedSendsLogs) },
    });
  }, [
    withheld,
    likeYou,
    withNotes,
    wantsOthers,
    notedPages,
    allPages,
    notedLikeYouLogs,
    allLikeYouLogs,
    sharedSendsLogs,
    viewerId,
    columns,
    hasVideo,
    boardName,
    followedUserIds,
  ]);

  // The read the next rows come from.
  const current = wantsOthers ? all : noted;
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, refetch: refetchCurrent } = current;
  const { refetch: refetchNotedLikeYou } = notedLikeYou;
  const { refetch: refetchAllLikeYou } = allLikeYou;

  // One page per end-reach. A page that failed waits for the retry button
  // instead of being asked for again on every scroll.
  const loadMore = useCallback(() => {
    if (!likeYou && hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
      // Two end-reaches in one frame both see "not fetching": the second joins the first.
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [likeYou, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);
  const retry = useCallback(() => {
    if (likeYou) {
      void refetchNotedLikeYou();
      if (!withNotes) {
        void refetchAllLikeYou();
      }
      return;
    }
    void (isFetchNextPageError ? fetchNextPage() : refetchCurrent());
  }, [likeYou, withNotes, refetchNotedLikeYou, refetchAllLikeYou, isFetchNextPageError, fetchNextPage, refetchCurrent]);

  if (likeYou) {
    const busy = notedLikeYou.isLoading || allLikeYou.isLoading;
    return {
      items,
      offline,
      busy,
      failed: !busy && (notedLikeYou.isError || allLikeYou.isError),
      hasMore: false,
      exhausted: notedLikeYou.isSuccess && (withNotes || allLikeYou.isSuccess),
      loadMore,
      retry,
      followsKnown,
    };
  }
  const busy = current.isLoading || isFetchingNextPage;
  return {
    items,
    offline,
    busy,
    failed: !busy && (current.isError || isFetchNextPageError),
    hasMore: hasNextPage,
    exhausted: (withNotes ? notesDone : wantsOthers && all.isSuccess && !hasNextPage) && !isFetchingNextPage,
    loadMore,
    retry,
    followsKnown,
  };
}
