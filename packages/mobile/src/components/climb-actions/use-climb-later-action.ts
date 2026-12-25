import { useCallback } from 'react';
import { useClimbLaterTaps } from '../../hooks/use-climb-later-taps';
import { climbLaterTargetOf } from '../../lib/climb-later/climb-later-target';
import type { UseClimbActionsArgs } from './use-climb-actions';

/** What the menu's Climb later row runs: the list's own removal, or save and take off. */
export function useClimbLaterAction({
  climb,
  boardConfig,
  onRemoveFromClimbLater,
  mirrorControl,
  dismissPlayerAndWait,
  dismissSourceSheet,
  openPlaylistInRoute,
  analyticsSource,
}: UseClimbActionsArgs): () => void {
  const { toggle } = useClimbLaterTaps();
  const isMirrored = mirrorControl?.isMirrored;
  // iOS draws a toast behind the player, a sheet and a modal route. The Wall
  // display passes none of these: `useClimbLaterTaps` knows it by itself.
  const quiet = !!(dismissPlayerAndWait || dismissSourceSheet || openPlaylistInRoute);
  const source = analyticsSource === 'play_drawer_menu' ? 'player' : 'climb_menu';
  return useCallback(() => {
    if (onRemoveFromClimbLater) {
      onRemoveFromClimbLater();
    } else if (climb && boardConfig) {
      toggle(climbLaterTargetOf(climb, boardConfig, isMirrored), source, { quiet, climbName: climb.name });
    }
  }, [onRemoveFromClimbLater, climb, boardConfig, toggle, isMirrored, source, quiet]);
}
