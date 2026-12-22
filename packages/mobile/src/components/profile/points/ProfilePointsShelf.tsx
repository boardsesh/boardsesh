// The Points section of your own Profile (#8409), connected. It reads the same
// standing as the drawer's row and the Your points screen (one cache entry),
// so the screen opens warm. The gate is the server's: while the
// `contribution-points` flag is off for this climber the standing comes back
// null and the shelf draws nothing. Mounted only while the section is shown,
// so a hidden section reads nothing.

import { memo, useCallback } from 'react';
import { trackProfileSectionTapped } from '../../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useContributionHistory, useContributionStanding } from '../../contributions/use-contribution-points';
import { ProfilePointsShelfView, type PointsShelfLook } from './ProfilePointsShelfView';

export type ProfilePointsShelfProps = {
  /** The signed-in climber: points are only ever their own. */
  userId: string;
  /** Stories pick the look; the Profile always ships `compact`. */
  look?: PointsShelfLook;
};

export const ProfilePointsShelf = memo(function ProfilePointsShelf({
  userId,
  look = 'compact',
}: ProfilePointsShelfProps) {
  const router = useScopedRouter();
  const { data: standing, isFetching } = useContributionStanding(userId);
  // Only the `recent` look shows history rows, so only it reads the first page.
  const { groups } = useContributionHistory(userId, look === 'recent');
  const openPoints = useCallback(() => {
    trackProfileSectionTapped('points', 'self');
    router.push('/contributions');
  }, [router]);
  // A placeholder only while a first read is on its way: offline, failed or
  // flag off with nothing kept draws nothing, and a kept standing shows.
  const loading = standing === undefined && isFetching;
  return (
    <ProfilePointsShelfView
      look={look}
      standing={standing}
      loading={loading}
      recentGroups={groups}
      onOpen={openPoints}
    />
  );
});
