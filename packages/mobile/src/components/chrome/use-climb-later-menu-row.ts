import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useClimbLaterCount, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { smartPlaylistHref } from '../../lib/smart-playlists';

export type ClimbLaterMenuRow = { label: string; onPress: () => void };

/**
 * "Climb later (3)" in the Climbs list's ⋯ menu: every climb the climber saved
 * for later, on every board, as the list it opens. With nothing saved it is just
 * "Climb later", and the list says how to fill it. Null when signed out, while
 * the list loads, and on a server without it.
 */
export function useClimbLaterMenuRow(): ClimbLaterMenuRow | null {
  const { t } = useTranslation(['climbs', 'common']);
  const router = useRouter();
  const count = useClimbLaterCount();
  const isReady = useClimbLaterStatus() === 'ready';
  const openList = useCallback(
    () => router.push(smartPlaylistHref('CLIMB_LATER', 'climbs_menu'), { withAnchor: true }),
    [router],
  );
  return useMemo(() => {
    if (!isReady) {
      return null;
    }
    const label = count > 0 ? t('mobile.listOptions.climbLater', { count }) : t('common:climbLater.title');
    return { label, onPress: openList };
  }, [isReady, count, t, openList]);
}
