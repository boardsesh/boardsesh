import { useCallback, useMemo } from 'react';
import { offlineBoardKeyForBoard } from '@boardsesh/offline-sync';
import type { MyBoardsInput, UserBoard } from '@boardsesh/shared-schema';
import { useMyBoards } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { searchedBoards } from '../../lib/which-climb/searched-boards';
import { useAuth } from '../../providers/auth-provider';
import { useOfflineBoards } from '../../settings/offline-boards';
import { isStuck } from './use-board-searches';

const NO_BOARDS: readonly UserBoard[] = [];
/**
 * The most the server gives at once (`MyBoardsInputSchema`). Without a number it is 20, and somebody who
 * follows more boards would not find a climb on the rest. It is part of the query's key, so this list is not
 * the one that the rest of the app keeps, and it has to be the same object every time.
 */
const MOST_BOARDS: MyBoardsInput = Object.freeze({ limit: 50 });

/** Where a name is looked up. Until the list of their boards is here, not finding something says little. */
export function useSearchedBoards(isOffline: boolean) {
  const { isAuthenticated } = useAuth();
  const roster = useMyBoards(MOST_BOARDS, { enabled: isAuthenticated, withBoardIds: true });
  // The app's own list has the first 20. This never asks for it, and only uses it when the longer one can't
  // come: the signal went after the app had started.
  const { data: firstBoards } = useMyBoards(undefined, { enabled: false });
  const { data: active } = useActiveBoard();
  const downloaded = useOfflineBoards();
  const saved = roster.data?.boards;
  const own = saved ?? (isStuck(roster) ? firstBoards?.boards : undefined) ?? NO_BOARDS;
  const walls = useMemo(() => {
    // The list of their boards isn't kept on the phone. After a start without a signal, what it knows of
    // them is what they downloaded.
    const known = new Set(own.map(({ uuid }) => uuid));
    const others = isOffline ? downloaded.filter(({ uuid }) => !known.has(uuid)) : [];
    const available = [...own, ...others];
    if (!active) {
      return available;
    }
    // Prefer the current roster's kit to an old active card. The ordinary
    // list and offline downloads can be missing the active card's ID.
    const current = saved?.find(({ uuid }) => uuid === active.uuid) ?? active;
    return [current, ...available.filter(({ uuid }) => uuid !== active.uuid)];
  }, [active, saved, own, downloaded, isOffline]);
  /** Without a signal, only the ones whose climbs are on this phone. */
  const reachable = useMemo(() => {
    const scopes = new Set(downloaded.map(offlineBoardKeyForBoard));
    return isOffline ? walls.filter((board) => scopes.has(offlineBoardKeyForBoard(board))) : walls;
  }, [walls, downloaded, isOffline]);
  const boards = useMemo(() => searchedBoards(null, walls, isOffline), [walls, isOffline]);
  const { refetch } = roster;
  const hasFailed = !isOffline && isStuck(roster);
  return {
    boards,
    /** An unavailable kit can still rule out an unrelated tick while offline. */
    knownWalls: walls,
    /** Every one of their boards by itself that can be searched now, the one they are on first. */
    walls: reachable,
    isLoading: !isOffline && roster.isLoading,
    hasFailed,
    /** They have no board at all, so there is nothing to search. */
    hasNone: !isOffline && roster.isSuccess && boards.length === 0,
    retry: useCallback(() => {
      if (hasFailed) {
        void refetch();
      }
    }, [hasFailed, refetch]),
  };
}
