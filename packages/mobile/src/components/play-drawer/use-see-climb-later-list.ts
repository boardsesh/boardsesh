import { useCallback } from 'react';
import { useGoToClimbLaterList } from '../../hooks/use-go-to-climb-later-list';
import type { DismissSurfaceAndWait } from '../create-climb/use-create-climb-navigation';
import { usePushAfterPlayerDismiss } from './use-push-after-player-dismiss';

/**
 * See list, from the player. The list is a page in a tab and the player covers
 * the tabs, so the player goes first. The pane beside the tabs stays up.
 */
export function useSeeClimbLaterList(dismissPlayerAndWait: DismissSurfaceAndWait | undefined): () => void {
  const goToList = useGoToClimbLaterList();
  const leavePlayer = usePushAfterPlayerDismiss(dismissPlayerAndWait, 'player-climb-later-list');
  return useCallback(() => leavePlayer(() => goToList('player')), [leavePlayer, goToList]);
}
