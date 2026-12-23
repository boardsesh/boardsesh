import { useMemo } from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  deriveGymCardModel,
  type CardBoardInput,
  type CardBoardsStatus,
  type FinderGym,
  type GymCardModel,
  type GymModelContext,
} from '@boardsesh/gym-finder';
import {
  GYM_BOARD_SETUPS,
  type GymBoardSetupsQueryResponse,
  type GymBoardSetupsQueryVariables,
} from '@boardsesh/graphql/operations';
import { GET_GYM_BY_SLUG, type GetGymBySlugQueryResponse } from '@boardsesh/graphql/operations/gyms';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { getHttpClient } from '../graphql/client';
import { useGymBoards } from '../graphql/hooks/use-gym-boards';
import { selectEffectiveOffline, useConnectivityField } from '../connectivity/use-connectivity';
import { useGymPageGym } from '../../components/gym-page/use-gym-page-data';

const gymBySlugKey = (slug: string) => ['gymBySlug', slug.toLowerCase()] as const;

/**
 * Starts the gym's own read on press-in, under the gym page's query key, so the
 * place card's website and claim line are often back by the time it opens.
 */
export function prefetchGymCard(queryClient: QueryClient, slug: string): void {
  void queryClient.prefetchQuery({
    queryKey: gymBySlugKey(slug),
    queryFn: () => getHttpClient().request<GetGymBySlugQueryResponse>(GET_GYM_BY_SLUG, { slug: slug.toLowerCase() }),
    staleTime: 60_000,
  });
}

/** Hoisted so the query keeps one `select` and memoizes the map across renders. */
function setupSourceByBoard(data: GymBoardSetupsQueryResponse) {
  return new Map(data.gymBoards.map((board) => [board.uuid, board.setupSource]));
}

/** Where each board's setup came from (#8961): the place card's sub-line per board. */
function useGymBoardSetups(gymUuid: string | null) {
  return useQuery({
    queryKey: ['gymBoardSetups', gymUuid],
    queryFn: () =>
      getHttpClient().request<GymBoardSetupsQueryResponse>(GYM_BOARD_SETUPS, {
        gymUuid: gymUuid ?? '',
      } satisfies GymBoardSetupsQueryVariables),
    select: setupSourceByBoard,
    enabled: gymUuid !== null,
    staleTime: 5 * 60_000,
  });
}

function boardsStatusOf({
  offline,
  detailFailed,
  boardsSettled,
  boardsFailed,
}: {
  offline: boolean;
  detailFailed: boolean;
  boardsSettled: boolean;
  boardsFailed: boolean;
}): CardBoardsStatus {
  if (detailFailed || boardsFailed) {
    return offline ? 'offline' : 'error';
  }
  if (boardsSettled) {
    return 'ready';
  }
  return offline ? 'offline' : 'loading';
}

export type GymPlaceCard = {
  model: GymCardModel;
  /** The gym's own record, once read: its uuid, logo and `canClaim`. */
  detail: Gym | null;
  /** The fetched boards, for [Use]. */
  boardsByUuid: ReadonlyMap<string, UserBoard>;
};

/**
 * The place card for a selected gym (verdict §3, pick E1). It draws at once
 * from the snapshot row, then fills in from the gym's record, its boards and
 * where each board's setup came from. Offline, the snapshot's boards stay and
 * the card says the board list needs a connection.
 */
export function useGymPlaceCard(gym: FinderGym, context: GymModelContext): GymPlaceCard {
  const offline = useConnectivityField(selectEffectiveOffline);
  const detailQuery = useGymPageGym(gym.slug);
  const detail = detailQuery.data ?? null;
  const gymUuid = detail?.uuid ?? null;
  const boardsQuery = useGymBoards(gymUuid);
  const setupsQuery = useGymBoardSetups(gymUuid);
  const boards = boardsQuery.data;
  const setups = setupsQuery.data;
  // A failed setup read leaves `setupSource` unknown, which reads "Setup not
  // confirmed": honest, and better than hiding boards that did load.
  const boardsSettled =
    boardsQuery.isSuccess && !boardsQuery.isPlaceholderData && (setupsQuery.isSuccess || setupsQuery.isError);
  const boardsStatus = boardsStatusOf({
    offline,
    detailFailed: detailQuery.isError && !detail,
    boardsSettled,
    boardsFailed: boardsQuery.isError,
  });
  const cardBoards = useMemo<CardBoardInput[] | null>(
    () =>
      boards
        ? boards.map((board) => ({
            uuid: board.uuid,
            boardType: board.boardType,
            layoutId: board.layoutId,
            sizeId: board.sizeId,
            angle: board.angle,
            isAngleAdjustable: board.isAngleAdjustable,
            setupSource: setups?.get(board.uuid) ?? null,
          }))
        : null,
    [boards, setups],
  );
  const boardsByUuid = useMemo(() => new Map((boards ?? []).map((board) => [board.uuid, board])), [boards]);
  // `detail` is the gym's own read: its `logoUrl` wins over the snapshot's
  // (a replaced logo's old file is gone), and null clears it.
  const model = useMemo(
    () => deriveGymCardModel({ gym, context, detail, boards: cardBoards, boardsStatus }),
    [gym, context, detail, cardBoards, boardsStatus],
  );
  return useMemo(() => ({ model, detail, boardsByUuid }), [model, detail, boardsByUuid]);
}
