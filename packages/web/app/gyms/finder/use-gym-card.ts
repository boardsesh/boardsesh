'use client';

import { useEffect, useRef, useState } from 'react';
import { isBoardConfigVisible, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import {
  GET_GYM_BOARDS,
  GET_GYM_BY_SLUG,
  GYM_BOARD_SETUPS,
  type GetGymBoardsQueryResponse,
  type GetGymBySlugQueryResponse,
  type GymBoardSetupsQueryResponse,
} from '@boardsesh/graphql/operations';
import type { CardBoardInput, CardBoardsStatus, GymCardDetail } from '@boardsesh/gym-finder';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

export type GymCardData = {
  detail: GymCardDetail | null;
  boards: CardBoardInput[] | null;
  boardsStatus: CardBoardsStatus;
};

const LOADING: GymCardData = { detail: null, boards: null, boardsStatus: 'loading' };

/**
 * What the place card adds to the snapshot row: the website, the listing state
 * and each board with where its setup came from (verdict §3). The
 * board list and its setup sources are two documents on purpose: an older
 * backend fails the second alone and the card reads "Setup not confirmed".
 *
 * The read is anonymous (the page is shared at the edge), so `canClaim`, which
 * needs a viewer, is false here; the claim line keys off the listing state and
 * the gym page makes the real check.
 *
 * `gymBoards` checks listing permission, not rollouts, so its boards pass the
 * rule the snapshot encoder applies (`isBoardConfigVisible`) with the launch
 * flags the page rendered with: a board behind an off flag stays off the card.
 */
export function useGymCard(
  slug: string | null,
  online: boolean,
  boardVisibility: BoardVisibilityFlags = {},
): GymCardData {
  const [data, setData] = useState<{ slug: string; card: GymCardData } | null>(null);
  // Read at fetch time: the page's flags never change under it, and a new
  // object for the same flags must not read the gym again.
  const visibilityRef = useRef(boardVisibility);
  useEffect(() => {
    visibilityRef.current = boardVisibility;
  }, [boardVisibility]);

  useEffect(() => {
    if (!slug) {
      return;
    }
    if (!online) {
      setData({ slug, card: { ...LOADING, boardsStatus: 'offline' } });
      return;
    }
    const controller = new AbortController();
    const client = createGraphQLHttpClient();
    const load = async () => {
      const { gymBySlug: gym } = await client.request<GetGymBySlugQueryResponse>({
        document: GET_GYM_BY_SLUG,
        variables: { slug },
        signal: controller.signal,
      });
      if (!gym) {
        throw new Error('gym not found');
      }
      const detail: GymCardDetail = {
        listingState: gym.listingState,
        website: gym.website,
        canClaim: gym.listingState !== 'RUN_BY_GYM',
        // Newer than the snapshot's path: a replaced logo's old file is gone.
        logoUrl: gym.logoUrl,
      };
      setData({ slug, card: { ...LOADING, detail } });
      const [boardsResult, setupsResult] = await Promise.allSettled([
        client.request<GetGymBoardsQueryResponse>({
          document: GET_GYM_BOARDS,
          variables: { gymUuid: gym.uuid },
          signal: controller.signal,
        }),
        client.request<GymBoardSetupsQueryResponse>({
          document: GYM_BOARD_SETUPS,
          variables: { gymUuid: gym.uuid },
          signal: controller.signal,
        }),
      ]);
      if (boardsResult.status === 'rejected') {
        throw boardsResult.reason;
      }
      const sources = new Map(
        setupsResult.status === 'fulfilled'
          ? setupsResult.value.gymBoards.map((board) => [board.uuid, board.setupSource] as const)
          : [],
      );
      const visibleBoards = boardsResult.value.gymBoards.filter((board) =>
        isBoardConfigVisible(board, visibilityRef.current),
      );
      const boards: CardBoardInput[] = visibleBoards.map((board) => ({
        uuid: board.uuid,
        boardType: board.boardType,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        angle: board.angle,
        isAngleAdjustable: board.isAngleAdjustable,
        setupSource: sources.get(board.uuid) ?? null,
      }));
      setData({ slug, card: { detail, boards, boardsStatus: 'ready' } });
    };
    load().catch(() => {
      if (!controller.signal.aborted) {
        setData((previous) => ({
          slug,
          card: { ...(previous?.slug === slug ? previous.card : LOADING), boardsStatus: 'error' },
        }));
      }
    });
    return () => controller.abort();
  }, [slug, online]);

  return data && data.slug === slug ? data.card : LOADING;
}
