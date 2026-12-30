import type { UserBoard } from '@boardsesh/shared-schema';
import { useCallback, useMemo, useState } from 'react';
import { useHasBeenFocused } from '../../hooks/use-has-been-focused';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { deriveFeedScopeInput, type FeedMode } from '../../lib/feed/feed-scope';
import { useHomeBoard } from '../../lib/graphql/hooks/use-home-board';
import { hapticLight } from '../../lib/haptics';

/** Whose sessions Home shows: the crew, one board or everyone. `isMenuShown` is false while the feed is hidden. */
export function useHomeFeedScope(isMenuShown: boolean) {
  // Feed scope. `mode` chooses the view — `crew` (people you follow) is the
  // default; `gym` is everyone on the selected board. `selectedBoard` is the
  // gym/board both views filter to (`null` = unscoped: crew across all boards,
  // or the "Everyone" global feed). It defaults to the inferred home board once
  // it resolves; the view stays on `crew`.
  const { board: homeBoard, isResolving: isResolvingHomeBoard, boards: ownedBoards } = useHomeBoard();
  const [mode, setMode] = useState<FeedMode>('crew');
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const [storedSelectedBoard, setSelectedBoard] = useState<UserBoard | null>(null);
  const selectedBoard = storedSelectedBoard && isBoardConfigVisible(storedSelectedBoard) ? storedSelectedBoard : null;
  // Once home-board inference settles, point the crew/gym filter at the home
  // board. The view stays on `crew`; with no home board it's the unfiltered crew.
  // During render, not in an effect: React re-renders with the board before it
  // commits, so nothing that waits on `scopeReady` (Fresh beta, the feeds) ever
  // asks once for every board and again for this one.
  // Until the climber picks a scope from the menu, the scope follows the home
  // board: a switch on the board card moves the gym feed and New benchmarks
  // with it. A board or Everyone picked from the menu stays.
  // `undefined` until inference first settles.
  const [scopedHomeBoardUuid, setScopedHomeBoardUuid] = useState<string | null | undefined>(undefined);
  const [hasChosenScope, setHasChosenScope] = useState(false);
  const homeBoardUuid = homeBoard?.uuid ?? null;
  if (!isResolvingHomeBoard && scopedHomeBoardUuid !== homeBoardUuid) {
    setScopedHomeBoardUuid(homeBoardUuid);
    if (!hasChosenScope) {
      setSelectedBoard(homeBoard);
    }
  }
  // Without the menu nobody can see or change the scope, and New benchmarks would keep going by it.
  if (!isMenuShown && (mode !== 'crew' || hasChosenScope)) {
    setMode('crew');
    setHasChosenScope(false);
    setSelectedBoard(homeBoard);
  }
  const hasDefaultedScope = scopedHomeBoardUuid !== undefined;
  // Fresh beta is always about the board on Home's board card, whatever the menu scopes.
  const betaBoard = homeBoard;

  const feedInput = useMemo(() => deriveFeedScopeInput(mode, selectedBoard?.uuid ?? null), [mode, selectedBoard]);
  // New benchmarks go by the selected board only when the climber is looking at
  // that board (gym mode); crew mode is every board of theirs.
  const liveBoardUuid = mode === 'gym' ? (selectedBoard?.uuid ?? null) : null;

  // Hold both queries until home-board inference settles, so a cold start never
  // fires the unscoped global feed first (initial state is gym + no board) and
  // then refetches the scoped/crew query — that double-fetch flickered the feed.
  // NativeTabs mounts every tab at launch, so the feeds also wait for Home's
  // first focus (see useHasBeenFocused); a launch on Climbs no longer pays them.
  const hasBeenFocused = useHasBeenFocused();
  const scopeReady = hasDefaultedScope && !isResolvingHomeBoard && hasBeenFocused;

  const handleSelectCrew = useCallback(() => {
    hapticLight();
    setMode('crew');
  }, []);

  const handleSelectBoard = useCallback((board: UserBoard) => {
    hapticLight();
    setHasChosenScope(true);
    setSelectedBoard(board);
    setMode('gym');
  }, []);

  const handleSelectEveryone = useCallback(() => {
    hapticLight();
    setHasChosenScope(true);
    setSelectedBoard(null);
    setMode('gym');
  }, []);

  const handleBrowseEveryone = useCallback(() => {
    setHasChosenScope(true);
    setSelectedBoard(null);
    setMode('gym');
  }, []);

  return {
    mode,
    homeBoard,
    ownedBoards,
    selectedBoard,
    betaBoard,
    feedInput,
    liveBoardUuid,
    hasBeenFocused,
    scopeReady,
    handleSelectCrew,
    handleSelectBoard,
    handleSelectEveryone,
    handleBrowseEveryone,
  };
}
