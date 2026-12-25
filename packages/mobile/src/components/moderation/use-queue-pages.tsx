import { useCallback, useEffect, type ReactElement } from 'react';
import type { OfflineQueryInput } from '../../hooks/use-offline-query-state';
import { QueueLoading, useQueuePlacard } from './use-queue-placard';

const LOADING = <QueueLoading />;

/** What a queue's list needs to know about its pages. */
export type QueuePages = {
  isRefreshing: boolean;
  isLoadingMore: boolean;
  /** In place of the cards: loading, or why there are none. Null for an empty queue. */
  placard: ReactElement | null;
  onRefresh: () => void;
  onEndReached: () => void;
};

type Queue = OfflineQueryInput & {
  items: readonly unknown[];
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isRefetching: boolean;
  refetch: () => Promise<unknown>;
  fetchNextPage: () => Promise<unknown>;
};

/** Turns the pages of a queue, one at a time. */
export function useQueuePages(queue: Queue): QueuePages {
  const { items, status, refetch, hasNextPage, isFetching, isFetchingNextPage, isRefetching, fetchNextPage } = queue;
  const onRefresh = useCallback(() => void refetch(), [refetch]);
  const placard = useQueuePlacard(queue, onRefresh);
  // One page per end-reach; never drains the queue.
  const onEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  // The last card on the page was answered, so there is no list left whose end can be reached.
  const isBetweenPages = items.length === 0 && hasNextPage;
  const shouldTurnPage = isBetweenPages && !isFetching && status !== 'error';
  useEffect(() => {
    if (shouldTurnPage) {
      void fetchNextPage();
    }
  }, [shouldTurnPage, fetchNextPage]);
  return {
    isRefreshing: isRefetching && !isFetchingNextPage,
    isLoadingMore: isFetchingNextPage,
    placard: placard ?? (isBetweenPages ? LOADING : null),
    onRefresh,
    onEndReached,
  };
}
