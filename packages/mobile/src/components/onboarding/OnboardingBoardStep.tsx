import { useCallback, useMemo } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { BoardCarousel } from '../board-discovery/BoardCarousel';
import type { DiscoveryBoardItem } from '../board-discovery/BoardDiscoveryCard';
import { userBoardsToItems } from '../board-discovery/board-items';
import { useSprayLabelOptions } from '../../lib/spray/use-spray-label-options';
import { sortViewerOwnedFirst } from '../board-discovery/board-card-actions';
import { useBoardOfflineState } from '../board-discovery/use-board-offline-state';
import { rankBoardsForRow } from '../../lib/onboarding/logbook-before-pick';
import type { ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import { useBlockBack } from './use-block-back';
import { OnboardingBoardStepView } from './OnboardingBoardStepView';

export type OnboardingBoardStepProps = {
  /** Body/subtext colour. */
  bodyColor: string;
  /** Opaque background under the reading text. */
  backgroundColor: string;
  /** The climber's own boards. Empty while loading, and empty on a failed load. */
  boards: UserBoard[];
  /** The board list request is still in flight. */
  isLoading: boolean;
  /** Whether the offline engine can offer a download at all (platform gate). */
  offlineDownloadsEnabled: boolean;
  /** Signed-in user id, so the carousel can put viewer-owned boards first. */
  currentUserId: string | undefined;
  /**
   * The one condition under which this step may be left without a board: no
   * usable connection AND nothing cached to choose from. `null` when there is no
   * such dead end, which is the normal case.
   */
  onSkipUnusable: (() => void) | null;
  /** The logbook brand chosen on the step before, whose boards lead the row; null keeps the order. */
  preferredRow?: ListRowKey | null;
  /** Bind this board and move on. */
  onSelect: (board: UserBoard) => void;
  /** Hand off to the full /boards picker. */
  onFindBoard: () => void;
};

/**
 * "Which board do you climb on?" — the second onboarding step, and the one that
 * makes the whole flow worth being mandatory.
 *
 * Two things happen here beyond picking a board. It **names the mechanism**:
 * board history is shared per named board, so which board you pick is what
 * decides whose sends you see. And it **offers the download**, once the board
 * is picked, because a board on the phone opens instantly and works on gym wifi
 * that has given up.
 *
 * Reuses `BoardCarousel` / `BoardDiscoveryCard` rather than growing a second
 * board slider — same cards and same active tick as `/boards`, with no card
 * menu: the only thing a card does here is answer the question. The layout is
 * `OnboardingBoardStepView`; this owns the board data and the back button.
 *
 * **There is no exit** (issue #4961), with exactly one exception: a climber who
 * is offline with nothing cached cannot be shown a usable choice, and stranding
 * them on a screen that can never resolve is worse than letting them past.
 * `onSkipUnusable` is that hatch, and it deliberately does not mark onboarding
 * complete — the gate brings them back on the next launch, when the network may
 * be there.
 */
export function OnboardingBoardStep({
  bodyColor,
  backgroundColor,
  boards,
  isLoading,
  offlineDownloadsEnabled,
  currentUserId,
  onSkipUnusable,
  preferredRow = null,
  onSelect,
  onFindBoard,
}: OnboardingBoardStepProps) {
  useBlockBack();

  const boardOfflineState = useBoardOfflineState();
  const labelOptions = useSprayLabelOptions();
  const items = useMemo(
    () =>
      userBoardsToItems(rankBoardsForRow(sortViewerOwnedFirst(boards, currentUserId), preferredRow), {
        activeUuid: null,
        offlineStateFor: boardOfflineState,
        currentUserId,
        labelOptions,
      }),
    [boards, boardOfflineState, currentUserId, labelOptions, preferredRow],
  );

  // Resolves the item back to its UserBoard. A refetch that drops a
  // board between render and tap is the only way to miss, and the right answer
  // there is to do nothing rather than bind something else.
  const findBoard = useCallback((key: string) => boards.find((board) => board.uuid === key), [boards]);

  const handleSelect = useCallback(
    (item: DiscoveryBoardItem) => {
      const board = findBoard(item.key);
      if (board) {
        onSelect(board);
      }
    },
    [findBoard, onSelect],
  );

  return (
    <OnboardingBoardStepView
      bodyColor={bodyColor}
      backgroundColor={backgroundColor}
      // No card menu: no pins, details, downloads or board management here,
      // only the choice of board. The download is offered once the board is picked.
      carousel={items.length > 0 ? <BoardCarousel items={items} onSelect={handleSelect} /> : null}
      isLoading={isLoading}
      offlineDownloadsEnabled={offlineDownloadsEnabled}
      onSkipUnusable={onSkipUnusable}
      onFindBoard={onFindBoard}
    />
  );
}
