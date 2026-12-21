import { useQuery } from '@tanstack/react-query';
import {
  GET_BOARD_UPCOMING_COMP,
  type BoardUpcomingComp,
  type GetBoardUpcomingCompQueryResponse,
  type GetBoardUpcomingCompQueryVariables,
} from '@boardsesh/graphql/operations/comp-climber';
import { getHttpClient } from '../graphql/client';

/** The server caches the answer for 5 minutes per board and drops it on every comp write; a minute here is enough. */
const BOARD_UPCOMING_COMP_STALE_TIME_MS = 60 * 1000;

export const boardUpcomingCompQueryKey = (boardUuid: string | null | undefined) =>
  ['boardUpcomingComp', boardUuid ?? null] as const;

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
  const query = useQuery({
    queryKey: boardUpcomingCompQueryKey(boardUuid),
    queryFn: () => fetchBoardUpcomingComp(boardUuid as string),
    enabled: options.enabled && Boolean(boardUuid),
    staleTime: BOARD_UPCOMING_COMP_STALE_TIME_MS,
  });
  return options.enabled ? (query.data ?? null) : null;
}
