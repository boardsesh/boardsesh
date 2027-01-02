import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useToast } from '../../providers/toast-provider';
import { announceQueued } from '../announce-queued';
import { reportError } from '../error-reporting';
import { getActiveBoardWriteGeneration } from '../graphql/use-active-board';
import { resolveBoardAngle } from './board-angle-store';
import {
  useActivateBoard,
  type ActivateBoardOptions,
  type ActivateBoardPick,
  type BoundBoard,
} from './use-activate-board';
import { useHomePicker } from './use-home-picker';

/** The picker slides away and the screen reader moves to the screen under it first, or that cuts the words off. */
const ANNOUNCE_DELAY_MS = 700;

type PickerActivationOptions = ActivateBoardOptions & {
  activeBoard: UserBoard | null;
  /** The climber's own boards, for the gym that the board you're on can lack after a cold start. */
  knownBoards: readonly UserBoard[];
};

/**
 * The picker's bind. Opened from Home's pill, or to ask "Which board?", it is also how a climber moves between the
 * boards of one gym, so a pick there does what such a move does elsewhere (`use-switch-board.ts`): the board comes back
 * at its last angle on this phone, a board that a climb was opened on is let go of, a crew hears of a move inside the
 * gym, and "Download X?" doesn't come up in a session.
 *
 * The list, the gym page and a friend's board bind with this. In any other opening, and on a gym page outside the
 * picker, it is `useActivateBoard`.
 *
 * Resolves to whether the board was bound. False when the pick was dropped, for a newer one or while another runs,
 * or when its write was refused: nothing may follow it.
 */
export function usePickerActivation({ activeBoard, knownBoards, onBound, ...options }: PickerActivationOptions) {
  const { isFromHome, isInSession, clearBoardOverride, tellCrew } = useHomePicker();
  const { showToast } = useToast();
  const { t } = useTranslation('boards');

  const onPickBound = useCallback(
    async (board: UserBoard, bound: BoundBoard) => {
      if (isFromHome) {
        clearBoardOverride();
        const gymOf = ({ uuid, gymUuid }: UserBoard) =>
          gymUuid ?? knownBoards.find((known) => known.uuid === uuid)?.gymUuid;
        const isOtherBoard = activeBoard !== null && activeBoard.uuid !== board.uuid;
        // A board somewhere else is never the crew's.
        if (isOtherBoard && gymOf(board) && gymOf(activeBoard) === gymOf(board)) {
          tellCrew(board);
        }
      }
      await onBound?.(board, bound);
    },
    [isFromHome, clearBoardOverride, knownBoards, activeBoard, tellCrew, onBound],
  );
  const activateBoard = useActivateBoard({
    ...options,
    onBound: onPickBound,
    offersDownload: !(isFromHome && isInSession),
  });

  const isPicking = useRef(false);
  return useCallback(
    async (board: UserBoard, pick?: ActivateBoardPick): Promise<boolean> => {
      if (!isFromHome) {
        return activateBoard(board, pick);
      }
      if (isPicking.current) {
        return false;
      }
      isPicking.current = true;
      try {
        const isCurrent = board.uuid === activeBoard?.uuid;
        const generation = getActiveBoardWriteGeneration();
        // The board you're on stays at the angle it is at.
        const angle = isCurrent ? activeBoard.angle : await rememberedAngle(board);
        // A board picked or cleared while that was read is the newer wish.
        if (generation !== getActiveBoardWriteGeneration()) {
          showToast(t('mobile.boardSwitchError'), 'error');
          return false;
        }
        const wasBound = await activateBoard({ ...board, angle }, pick);
        if (wasBound && !isCurrent) {
          setTimeout(() => announceQueued(t('mobile.gymPicks.switchedTo', { board: board.name })), ANNOUNCE_DELAY_MS);
        }
        return wasBound;
      } finally {
        isPicking.current = false;
      }
    },
    [isFromHome, activateBoard, activeBoard, showToast, t],
  );
}

/** A failed read costs the remembered angle, not the pick. */
async function rememberedAngle(board: UserBoard): Promise<number> {
  try {
    return await resolveBoardAngle(board);
  } catch (error: unknown) {
    reportError(error);
    return board.angle;
  }
}
