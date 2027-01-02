import { useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useBoardShortcutNavigation } from '../../../lib/boards/use-board-shortcut-navigation';
import { useHomeBoard } from '../../../lib/graphql/hooks/use-home-board';
import { withKnownPlace } from './home-board-summary';

export type HomeBoardStatus =
  | 'loading'
  /** The stored board could not be read. */
  | 'failed'
  | 'noBoard'
  | 'board';

/**
 * The board you're on, for the pill in the bar and the tiles under it. Both read
 * it here, so they agree, except while the pill keeps the last board until a
 * closing screen has gone (`HomeBoardPill`). It is `useHomeBoard`, which every
 * board-bound section reads.
 */
export function useHomeBoardState() {
  const { board: homeBoard, boards, isResolving } = useHomeBoard();
  const knownBoard = useMemo(() => homeBoard && withKnownPlace(homeBoard, boards), [homeBoard, boards]);
  const { boardQuery, openBoardSwitcher, retryBoard } = useBoardShortcutNavigation(
    '/(tabs)/home',
    // With a board in the bar, a change comes back to Home. The very first pick goes on to Climbs.
    knownBoard !== null,
  );
  /** They picked it. False for a board Home worked out from their own, which nothing else in the app knows yet. */
  const isPicked = !!boardQuery.data;
  // The board they picked is stored but unreadable. One worked out from their boards could be
  // another, and Climb would save that over their pick, so Home offers a retry instead.
  const hasFailed = boardQuery.isError && !isPicked;
  const board: UserBoard | null = hasFailed ? null : knownBoard;

  const resolveStatus = (): HomeBoardStatus => {
    if (hasFailed) {
      return 'failed';
    }
    if (board) {
      return 'board';
    }
    return isResolving ? 'loading' : 'noBoard';
  };
  return { status: resolveStatus(), board, isPicked, openBoardSwitcher, retryBoard };
}
