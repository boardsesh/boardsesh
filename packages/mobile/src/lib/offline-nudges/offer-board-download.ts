import type { UserBoard } from '@boardsesh/shared-schema';
import type { useConfirmBoardDownload } from '../../offline/use-confirm-board-download';
import { offlineBoardKeyForBoard } from '../../settings';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { type NudgeEventContext, trackNudgeAccepted, trackNudgeDismissed, trackNudgeShown } from './nudge-analytics';
import { newExposureId } from './nudge-exposure-id';

/** For these two surfaces, the size dialog itself is the offer. A board
 * scrolling past in a carousel, or a failed quote, is not an impression. */
export async function offerBoardDownload(
  surface: 'board_card' | 'onboarding',
  board: UserBoard,
  downloadedBoardCount: number,
  confirmAndDownload: ReturnType<typeof useConfirmBoardDownload>['confirmAndDownload'],
): Promise<void> {
  const generation = captureAuthCredentialGeneration();
  const context: NudgeEventContext = {
    primaryAction: 'single_board',
    offersAllBoards: false,
    surface,
    boardType: board.boardType,
    layoutId: board.layoutId,
    scopeKey: offlineBoardKeyForBoard(board),
    downloadedBoardCount,
    nudgeExposureId: newExposureId(),
  };
  let shown = false;
  const confirmed = await confirmAndDownload(board, {
    ...(surface === 'onboarding' ? ({ trigger: 'onboarding', source: 'onboarding' } as const) : {}),
    nudgeExposureId: context.nudgeExposureId,
    onDialog: () => {
      shown = true;
      trackNudgeShown(context);
    },
  });
  if (!shown || !isAuthCredentialGenerationCurrent(generation)) {
    return;
  }
  if (confirmed) {
    trackNudgeAccepted(context, 'single_board');
  } else {
    trackNudgeDismissed(context, 'once');
  }
}
