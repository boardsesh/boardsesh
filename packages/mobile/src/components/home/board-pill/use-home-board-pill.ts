import { useCallback, useMemo } from 'react';
import { homeBoardPillTapped, type HomeBoardPillAction } from '@boardsesh/analytics';
import { track } from '../../../lib/analytics';
import { useOpenHalfPicker } from '../../../lib/boards/use-open-half-picker';
import { homeBoardSummary } from './home-board-summary';
import { useHomeBoardState, type HomeBoardStatus } from './use-home-board-state';
import type { HomeBoardPillState } from './use-home-board-pill-copy';

const ACTIONS: Record<HomeBoardStatus, HomeBoardPillAction | null> = {
  board: 'switch',
  noBoard: 'find',
  failed: 'retry',
  loading: null,
};

/** The board in Home's bar: what it says and what a tap does. The caller owns the haptic. */
export function useHomeBoardPill() {
  const { status, board, openBoardSwitcher, retryBoard } = useHomeBoardState();
  const openHalfPicker = useOpenHalfPicker('/(tabs)/home');
  const state = useMemo<HomeBoardPillState>(
    () =>
      status === 'board' && board
        ? { kind: 'board', summary: homeBoardSummary(board) }
        : { kind: status === 'board' ? 'loading' : status },
    [status, board],
  );

  const action = ACTIONS[status];
  const onPress = useCallback(() => {
    if (!action) {
      return;
    }
    const event = homeBoardPillTapped({ action, boardType: board?.boardType ?? null });
    track(event.name, event.properties);
    if (action === 'retry') {
      retryBoard();
    } else if (board) {
      openHalfPicker({ gymUuid: board.gymUuid ?? null, leadUuids: [board.uuid] });
    } else {
      openBoardSwitcher();
    }
  }, [action, board, openBoardSwitcher, openHalfPicker, retryBoard]);

  return { board, state, onPress };
}
