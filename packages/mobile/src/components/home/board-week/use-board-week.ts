import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import {
  GET_WEEK_ON_BOARD,
  type GetWeekOnBoardQueryResponse,
  type GetWeekOnBoardQueryVariables,
} from '@boardsesh/graphql/operations/week-on-board';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useIsAppBackgrounded } from '../../../lib/app-visibility';
import { getHttpClient } from '../../../lib/graphql/client';
import { useHomeBoard } from '../../../lib/graphql/hooks/use-home-board';
import { weekOnBoardQueryKey } from '../../../lib/graphql/query-keys';
import { useActiveBoard } from '../../../lib/graphql/use-active-board';
import { useAuth } from '../../../providers/auth-provider';

/** Trending is worked out nightly and New is cached for an hour on the server. */
const STALE_MS = 15 * 60 * 1000;
/** Of each list. The rest is behind See all. */
const CLIMBS = 10;

export type BoardWeek = GetWeekOnBoardQueryResponse['weekOnBoard'] & {
  /** The board the lists are for, the one in Home's bar. */
  board: UserBoard;
};

/**
 * Trending and New on the home board, in one request. Null while there is nothing to draw: signed
 * out, no board or one still being worked out, a stored board that can't be read, a spray wall,
 * while loading, on a server without the query, and when both lists are empty.
 *
 * Its own request and never part of a batch, so a server that does not know the field costs Home
 * only this section.
 *
 * Without `asks` it only reads what the section has already asked for.
 */
export function useBoardWeek({ asks = true }: { asks?: boolean } = {}): BoardWeek | null {
  const { isAuthenticated } = useAuth();
  const { board, isResolving } = useHomeBoard();
  const { data: activeBoard, isError: activeBoardFailed } = useActiveBoard();
  const { userId: viewerId } = useStoredUserId(isAuthenticated);
  const isFocused = useIsFocused();
  const backgrounded = useIsAppBackgrounded();
  // A stored board that can't be read leaves the home board guessed, and it may not be theirs.
  const hasFailed = activeBoardFailed && !activeBoard;
  const canAsk = isAuthenticated && !!viewerId && !isResolving && !hasFailed;
  // A spray wall has no lists.
  const askedFor = canAsk && board && board.boardType !== 'spray' ? board : null;

  const queryKey = weekOnBoardQueryKey(viewerId ?? '', askedFor?.uuid, askedFor?.sizeId, askedFor?.angle);
  const { data } = useQuery({
    queryKey,
    // An angle change keeps the rows up while the new ones load. Another account, board or size
    // never shows them: everything in the key but the angle has to be the same.
    placeholderData: (previous, previousQuery) =>
      previousQuery && queryKey.slice(0, -1).every((part, index) => previousQuery.queryKey[index] === part)
        ? previous
        : undefined,
    enabled: asks && askedFor !== null,
    staleTime: STALE_MS,
    retry: false,
    // Home stays mounted under the other tabs. A tick logged there marks this stale, and it asks
    // once when Home is back in front, not once per tick.
    subscribed: isFocused && !backgrounded,
    queryFn: async () => {
      // `enabled` keeps this from running without a board.
      const { uuid, sizeId, angle } = askedFor as UserBoard;
      const response = await getHttpClient().request<GetWeekOnBoardQueryResponse, GetWeekOnBoardQueryVariables>(
        GET_WEEK_ON_BOARD,
        { input: { boardUuid: uuid, sizeId, angle, limit: CLIMBS } },
      );
      return response.weekOnBoard;
    },
  });

  if (!askedFor || !data || (data.trending.climbs.length === 0 && data.new.climbs.length === 0)) {
    return null;
  }
  return { ...data, board: askedFor };
}
