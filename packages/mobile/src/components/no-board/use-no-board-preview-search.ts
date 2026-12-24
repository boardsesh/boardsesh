import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { DEFAULT_CLIMB_FILTER_STATE, toClimbSearchInput } from '@boardsesh/climb-filters';
import { staleTimeUnlessEmpty, useInfiniteSearchClimbs } from '../../lib/graphql/hooks/use-infinite-search-climbs';
import type { NoBoardPreviewConfig } from '../../lib/boards/no-board-preview';

/** How many climbs the preview lists. One page, never a second. */
export const NO_BOARD_PREVIEW_PAGE_SIZE = 30;

// The popular order barely moves within a session, and a chip the climber has
// already looked at should come back lit at once. An empty page is the
// exception: it is also what a search answers with while there is no
// connection, so it is asked for again once there is one.
const PREVIEW_STALE_TIME_MS = 60 * 60 * 1000;
const PREVIEW_SEARCH_OPTIONS = { staleTime: staleTimeUnlessEmpty(PREVIEW_STALE_TIME_MS) };

const PREVIEW_PAGINATION = { page: 0, pageSize: NO_BOARD_PREVIEW_PAGE_SIZE };

const EMPTY_CLIMBS: Climb[] = [];

/** A name shorter than this is not searched: one letter matches half the board. */
const MIN_NAME_QUERY_LENGTH = 2;

/** How the visible setup's search ended. */
export type NoBoardPreviewSearchOutcome = 'ready' | 'error' | 'empty';

export function useNoBoardPreviewSearch(
  config: NoBoardPreviewConfig,
  active: boolean,
  searchName: string,
  onSearchSettled: (outcome: NoBoardPreviewSearchOutcome) => void,
) {
  // Climbs have been on screen. Before that a failed or empty search is the
  // owner's cue to take the preview away, so only the unlit wall and skeleton
  // rows show. After it, the climber chose another board type from a working
  // list: that setup's failure is shown in place, with the chips still there
  // to go back.
  const [hasShownClimbs, setHasShownClimbs] = useState(false);

  // A name is only searched once the preview is up. Until then the screen may
  // still be handed back to the placard, and a name with no match must never
  // be what does that.
  const typedName = searchName.trim();
  const nameQuery = hasShownClimbs && typedName.length >= MIN_NAME_QUERY_LENGTH ? typedName : '';
  const searching = nameQuery.length > 0;

  const searchInput = useMemo(
    () =>
      toClimbSearchInput(
        DEFAULT_CLIMB_FILTER_STATE,
        config,
        PREVIEW_PAGINATION,
        nameQuery ? { name: nameQuery } : undefined,
      ),
    [config, nameQuery],
  );
  // `fetchNextPage` is never called: one page is the whole preview.
  const {
    data: searchPages,
    isError,
    isFetching,
    isPaused,
    failureCount,
    refetch,
  } = useInfiniteSearchClimbs(searchInput, active, PREVIEW_SEARCH_OPTIONS);
  const firstPage = searchPages?.pages[0];
  const climbs = firstPage?.climbs ?? EMPTY_CLIMBS;
  const hasClimbs = climbs.length > 0;

  // The first failed attempt already counts as an error. React Query would
  // retry twice more before saying so itself, and that is seconds of skeleton
  // on a backend that is not answering. The retries carry on behind whatever
  // is shown instead, and a late success fills the cache.
  const searchFailed = isError || failureCount > 0;
  // A cached empty page can come from the offline fallback. Reporting it while
  // a refresh runs would unmount the query before its replacement arrives.
  function resolveSearchOutcome(): NoBoardPreviewSearchOutcome | null {
    if (hasClimbs) {
      return 'ready';
    }
    if (firstPage && (isFetching || isPaused)) {
      return null;
    }
    if (searchFailed) {
      return 'error';
    }
    return firstPage ? 'empty' : null;
  }
  const searchOutcome = resolveSearchOutcome();
  // The latch is set here, after the owner has been told, and not during
  // render: a name already in the field would otherwise turn this into a name
  // search before the effect ran, and the owner would never hear `ready`. Only
  // the setup's own list can set it, since `searching` is false until it has.
  useEffect(() => {
    if (!active || searchOutcome === null || searching) {
      return;
    }
    onSearchSettled(searchOutcome);
    if (searchOutcome === 'ready') {
      setHasShownClimbs(true);
    }
    // Switching setups should report even when both have the same outcome.
  }, [active, searchOutcome, searching, config, onSearchSettled]);
  const nameHasNoMatch = searching && searchOutcome === 'empty';
  const showProblem = hasShownClimbs && !nameHasNoMatch;
  const inlineProblem = showProblem && (searchOutcome === 'error' || searchOutcome === 'empty') ? searchOutcome : null;
  const handleRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return { climbs, hasClimbs, searching, nameQuery, nameHasNoMatch, inlineProblem, handleRetry };
}
