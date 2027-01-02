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
 * The picker's bind. Opened from Home's pill it is also how a climber moves between the boards of one gym, so a pick
 * there does what such a move does elsewhere (`use-switch-board.ts`): the board comes back at its last angle on this
 * phone, a board that a climb was opened on is let go of, a crew hears of a move inside the gym, and "Download X?"
 * doesn't come up in a session.
 *
 * The list, the gym page and a friend's board bind with this. Opened from anywhere else than Home, and on a gym page
 * outside the picker, it is `useActivateBoard`.
 *
 * Resolves to false when a pick was dropped, for a newer one or while another runs: nothing may follow it.
 */
export function usePickerActivation({ activeBoard, knownBoards, onBound, ...options }: PickerActivationOptions) {
  const { isFromHome, isInSession, clearBoardOverride, tellCrew } = useHomePicker();
  const { showToast } = useToast();
  const { t } = useTranslation('boards');
  const wasBound = useRef(false);

  const onPickBound = useCallback(
    async (board: UserBoard, bound: BoundBoard) => {
      wasBound.current = true;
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
        await activateBoard(board, pick);
        return true;
      }
      if (isPicking.current) {
        return false;
      }
      isPicking.current = true;
      wasBound.current = false;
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
        await activateBoard({ ...board, angle }, pick);
        if (wasBound.current && !isCurrent) {
          setTimeout(() => announceQueued(t('mobile.gymPicks.switchedTo', { board: board.name })), ANNOUNCE_DELAY_MS);
        }
      } finally {
        isPicking.current = false;
      }
      return true;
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
