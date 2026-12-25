import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  smartListKeyPrefix,
  smartPlaylistPagesOptions,
  usePlaylistsAdapter,
  useSmartPlaylist,
  type SmartPlaylistActiveBoardInput,
  type SmartPlaylistRequest,
} from '@boardsesh/playlists-react';
import type { Climb } from '@boardsesh/queue';
import type { LocalClimbLaterListResponse } from '../../db/queries/get-climb-later-list-local';

export const climbKey = (boardType: string, climbUuid: string) => `${boardType}\u0000${climbUuid}`;

/** As long as the list itself holds its pages. */
const ANSWER_STALE_MS = 5 * 60 * 1000;

/**
 * What the server said about the climbs that are still missing: `listed`, the
 * page came and they are not on it; `failed`, no page, or this phone answered
 * for the server and lacks them too. Null while it has not said.
 */
export type FirstPageAnswer = 'listed' | 'failed' | null;

/**
 * The Climb later list's cached pages, for Home, and its first page from the
 * server when they do not hold every climb in `wantedKeys`.
 *
 * Home only looks at the list's cache entry. As a reader of its own it would
 * fetch every page the climber had scrolled through each time a send marked the
 * list stale. It asks for one page, into that same entry, so See all opens on
 * rows that are there already.
 */
export function useClimbLaterFirstPage({
  viewerId,
  activeBoardInput,
  wantedKeys,
  enabled,
}: {
  viewerId: string;
  activeBoardInput: SmartPlaylistActiveBoardInput | undefined;
  /** The climbs to find (`climbKey`). */
  wantedKeys: readonly string[];
  enabled: boolean;
}): { listedClimbs: ReadonlyMap<string, Climb>; missing: readonly string[]; answer: FirstPageAnswer } {
  const queryClient = useQueryClient();
  const { executeGraphQL } = usePlaylistsAdapter();
  const request: SmartPlaylistRequest = { smartPlaylistType: 'CLIMB_LATER', userId: viewerId, activeBoardInput };
  // Never loads: a disabled reader sees the pages and sends no request.
  const { query: list, allClimbs } = useSmartPlaylist({ ...request, tokenLoading: true });
  const listedClimbs = useMemo(
    () => new Map(allClimbs.map((climb) => [climbKey(climb.boardType ?? '', climb.uuid), climb])),
    [allClimbs],
  );
  const missing = useMemo(() => wantedKeys.filter((key) => !listedClimbs.has(key)), [wantedKeys, listedClimbs]);

  const pages = smartPlaylistPagesOptions(request, executeGraphQL);
  const ask = useQuery({
    // Under the list's prefix, so what marks the list stale asks again. Its data
    // stays null: the code that edits the list's cached pages skips it.
    queryKey: [...smartListKeyPrefix('CLIMB_LATER'), viewerId, 'home', activeBoardInput ?? null, missing],
    enabled: enabled && missing.length > 0,
    // A page that failed, or was given up while it waited for the signal, is asked
    // for again at the next visit, and with the signal back.
    staleTime: () => (queryClient.getQueryState(pages.queryKey)?.status === 'success' ? ANSWER_STALE_MS : 0),
    queryFn: async (): Promise<null> => {
      const listQuery = queryClient.getQueryCache().find({ queryKey: pages.queryKey });
      // A mounted list keeps itself up to date, and one page would cut its rows
      // short. One that failed does not try again by itself, so Home does.
      if (!listQuery?.isActive() || listQuery.state.status === 'error') {
        // A failure shows on the list's own entry, read above.
        await queryClient.prefetchInfiniteQuery({ ...pages, pages: 1 });
      }
      return null;
    },
  });

  const page: LocalClimbLaterListResponse['smartPlaylist'] | undefined = list.data?.pages[0];
  // With no signal a retry pauses on the list's own entry. The errors are counted
  // because the status starts over with each new try.
  const isFailed =
    ask.fetchStatus === 'paused' ||
    list.fetchStatus === 'paused' ||
    (list.errorUpdateCount > 0 && !list.isSuccess) ||
    (page?.notOnPhoneCount ?? 0) > 0;
  // An open list that is reading again still holds its old pages meanwhile.
  const isListed = ask.isSuccess && list.isSuccess && list.fetchStatus !== 'fetching';
  let answer: FirstPageAnswer = null;
  if (missing.length > 0 && (isFailed || isListed)) {
    answer = isFailed ? 'failed' : 'listed';
  }
  return { listedClimbs, missing, answer };
}
