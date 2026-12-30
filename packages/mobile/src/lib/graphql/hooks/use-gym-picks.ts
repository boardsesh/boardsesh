// A gym's picks for the "New here?" shelf (epic #8915, docs/product/gym-picks.md).
//
// Its own module, like use-gym-boards.ts, so it can be imported under Vitest
// without the hooks barrel.

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  GET_GYM_PICKS,
  GET_GYM_PICKS_FOR_HOME,
  type GetGymPicksQueryResponse,
  type GymPickRow,
} from '@boardsesh/graphql/operations';
import { useIsBoardConfigVisible } from '../../../hooks/use-board-visibility';
import { getHttpClient } from '../client';
import { gymPicksForHomeQueryKey, gymPicksViewerQueryKey } from '../query-keys';

/** Picks change when staff save, which is rare; a gym page visit need not refetch them. */
const GYM_PICKS_STALE_TIME_MS = 5 * 60 * 1000;

const NO_PICKS: readonly GymPickRow[] = [];

export type UseGymPicksOptions = {
  /** Off while the kill switch is on, or before the gym resolves. */
  enabled: boolean;
  /** Part of the key: staff and climbers get different picks for the same gym. */
  viewerId: string | null;
  /** Home gets the picks for regulars too, and keeps them apart from the ones for newcomers. */
  forHome?: boolean;
};

/**
 * The gym's picks in the server's order, minus any whose board this phone
 * hides (`useIsBoardConfigVisible`, the same filter as the gym's board list).
 * The plain HTTP client: the gym page is online only. A failed read (an older
 * backend without `gymPicks`, or no connection) reads as no picks, so the page
 * just leaves the section out; it is not retried on every focus.
 */
export function useGymPicks(gymUuid: string | null, { enabled, viewerId, forHome = false }: UseGymPicksOptions) {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const selectVisiblePicks = useCallback(
    (response: GetGymPicksQueryResponse) => response.gymPicks.filter((pick) => isBoardConfigVisible(pick.board)),
    [isBoardConfigVisible],
  );
  const query = useQuery({
    queryKey: (forHome ? gymPicksForHomeQueryKey : gymPicksViewerQueryKey)(gymUuid ?? '', viewerId),
    queryFn: () =>
      getHttpClient().request<GetGymPicksQueryResponse>(forHome ? GET_GYM_PICKS_FOR_HOME : GET_GYM_PICKS, {
        gymUuid,
      }),
    select: selectVisiblePicks,
    enabled: enabled && gymUuid != null,
    staleTime: GYM_PICKS_STALE_TIME_MS,
    retry: 1,
  });
  return {
    picks: query.data ?? NO_PICKS,
    // An answer is in hand: a failed refetch keeps the last one, a failed first read has none.
    loaded: query.data !== undefined,
    isLoading: query.isPending && enabled,
    // The first read is on the wire. False once it fails, and while it is paused with no connection.
    isFirstReadInFlight: query.isLoading,
    refetch: query.refetch,
  };
}
