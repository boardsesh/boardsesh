import { useCallback } from 'react';
import { noteClimbsTouched } from '../../lib/gym-arrival/arrival-climbs-visit';
import { useDrawerHost } from '../../providers/drawer-host-provider';

/** Opens the board's "now on the wall" sheet over Climbs, and puts away the tip that points at it. */
export function useOpenBoardDetail(dismissRevealTip: () => void): () => void {
  const { openBoardSheet } = useDrawerHost();
  return useCallback(() => {
    noteClimbsTouched();
    openBoardSheet();
    dismissRevealTip();
  }, [openBoardSheet, dismissRevealTip]);
}
