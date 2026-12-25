import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import type { DismissSurfaceAndWait } from '../create-climb/use-create-climb-navigation';
import { usePushAfterPlayerDismiss } from './use-push-after-player-dismiss';

/**
 * See list, from the player. The list is a page in a tab and the player covers
 * the tabs, so the player goes first. The pane beside the tabs stays up.
 */
export function useSeeClimbLaterList(dismissPlayerAndWait: DismissSurfaceAndWait | undefined): () => void {
  const router = useRouter();
  const leavePlayer = usePushAfterPlayerDismiss(dismissPlayerAndWait, 'player-climb-later-list');
  // With Discover's first page under it, for Back.
  const openList = useCallback(
    () => router.push(smartPlaylistHref('CLIMB_LATER', 'player'), { withAnchor: true }),
    [router],
  );
  return useCallback(() => leavePlayer(openList), [leavePlayer, openList]);
}
