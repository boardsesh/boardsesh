import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useClimbLaterCount } from '../../hooks/use-climb-later-saves';
import { smartPlaylistHref } from '../../lib/smart-playlists';

export type ClimbLaterMenuRow = { label: string; onPress: () => void };

/**
 * "Climb later (3)" in the Climbs list's ⋯ menu: every climb the climber saved
 * for later, on every board, as the list it opens. Null while nothing is saved,
 * which is also what signed out and an older server look like.
 */
export function useClimbLaterMenuRow(): ClimbLaterMenuRow | null {
  const { t } = useTranslation('climbs');
  const router = useRouter();
  const count = useClimbLaterCount();
  const openList = useCallback(
    () => router.push(smartPlaylistHref('CLIMB_LATER', 'climbs_menu'), { withAnchor: true }),
    [router],
  );
  return useMemo(
    () => (count > 0 ? { label: t('mobile.listOptions.climbLater', { count }), onPress: openList } : null),
    [count, t, openList],
  );
}
