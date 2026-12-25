import { useCallback } from 'react';
import { boardSupportsMirroring } from '@boardsesh/play-view';
import { useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import type { MiniPlayerButtonId } from '../../lib/mini-player-buttons';
import { isMiniPlayerButtonAvailable, type MiniPlayerAvailability } from './mini-player-button-availability';

type AvailabilityInput = Omit<MiniPlayerAvailability, 'mirror' | 'climbLaterReady'> & {
  /** The climb's own board, as the player decides whether it shows ⇄. Null while none is resolved. */
  boardName: string | null;
  layoutId: number | null;
};

/** `isMiniPlayerButtonAvailable` for the climb on the bar. The same function until an answer can change. */
export function useMiniPlayerButtonAvailability({
  boardName,
  layoutId,
  inTimedBlock,
  signedIn,
  isDraft,
  angleAdjustable,
  playerRouteUp,
  tablet,
}: AvailabilityInput): (buttonId: MiniPlayerButtonId) => boolean {
  const mirror = boardName !== null && layoutId !== null ? boardSupportsMirroring(boardName, layoutId) : false;
  const climbLaterReady = useClimbLaterStatus() === 'ready';
  return useCallback(
    (buttonId) =>
      isMiniPlayerButtonAvailable(buttonId, {
        inTimedBlock,
        mirror,
        signedIn,
        climbLaterReady,
        isDraft,
        angleAdjustable,
        playerRouteUp,
        tablet,
      }),
    [inTimedBlock, mirror, signedIn, climbLaterReady, isDraft, angleAdjustable, playerRouteUp, tablet],
  );
}
