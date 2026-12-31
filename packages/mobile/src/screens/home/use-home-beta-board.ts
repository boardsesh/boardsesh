import { useHasBeenFocused } from '../../hooks/use-has-been-focused';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useHomeBoard } from '../../lib/graphql/hooks/use-home-board';

/** The board Fresh beta shows, and when Home may start asking for things. */
export function useHomeBetaBoard() {
  const { board: homeBoard, isResolving } = useHomeBoard();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const betaBoard = homeBoard && isBoardConfigVisible(homeBoard) ? homeBoard : null;
  // NativeTabs mounts every tab at launch, so Home's reads wait for its first
  // focus (see useHasBeenFocused); a launch on Climbs doesn't pay for them.
  const hasBeenFocused = useHasBeenFocused();
  // Fresh beta also waits for the home board, so a cold start never asks once
  // for every board and again for this one.
  const boardReady = !isResolving && hasBeenFocused;
  return { betaBoard, hasBeenFocused, boardReady };
}
