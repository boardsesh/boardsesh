import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  GET_BOARD_UPCOMING_COMP,
  type BoardUpcomingComp,
  type GetBoardUpcomingCompQueryResponse,
  type GetBoardUpcomingCompQueryVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';

/** The server caches the answer for 5 minutes per board and drops it on every comp write; a minute here is enough. */
const BOARD_UPCOMING_COMP_STALE_TIME_MS = 60 * 1000;

export const BOARD_UPCOMING_COMP_QUERY_KEY = ['boardUpcomingComp'] as const;
export const boardUpcomingCompQueryKey = (boardUuid: string | null | undefined) =>
  [...BOARD_UPCOMING_COMP_QUERY_KEY, boardUuid ?? null] as const;

export async function fetchBoardUpcomingComp(boardUuid: string): Promise<BoardUpcomingComp | null> {
  const variables: GetBoardUpcomingCompQueryVariables = { boardUuid };
  const response = await getHttpClient().request<GetBoardUpcomingCompQueryResponse>(GET_BOARD_UPCOMING_COMP, variables);
  return response.boardUpcomingComp;
}

/**
 * The board's live comp, or its next one within 7 days (`boardUpcomingComp`).
 * Null when there is none, while it loads, or when the board cannot be read.
 * Cheap enough for the Climbs header and the player to share: one cached read
 * per board a minute, no stream. Pass `enabled: false` while the `gym-comps`
 * flag is off.
 */
export function useBoardUpcomingComp(
  boardUuid: string | null | undefined,
  options: { enabled: boolean },
): BoardUpcomingComp | null {
  return useBoardUpcomingCompState(boardUuid, options).upcoming;
}

/**
 * `useBoardUpcomingComp`, plus whether its answer is in: `settled` is true once
 * the read answered, failed or is parked offline, and at once while it is off.
 */
export function useBoardUpcomingCompState(
  boardUuid: string | null | undefined,
  options: { enabled: boolean },
): { upcoming: BoardUpcomingComp | null; settled: boolean } {
  const enabled = options.enabled && Boolean(boardUuid);
  const query = useQuery({
    queryKey: boardUpcomingCompQueryKey(boardUuid),
    queryFn: () => fetchBoardUpcomingComp(boardUuid as string),
    enabled,
    staleTime: BOARD_UPCOMING_COMP_STALE_TIME_MS,
  });
  const upcoming = options.enabled ? (query.data ?? null) : null;
  const settled = !enabled || query.data !== undefined || query.error !== null || query.fetchStatus === 'paused';
  return useMemo(() => ({ upcoming, settled }), [upcoming, settled]);
}
