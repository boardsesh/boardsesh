// The Points section of your own Profile (#8409), connected. It reads the same
// standing as the drawer's row and the Your points screen (one cache entry),
// so the screen opens warm. The gate is the server's: while the
// `contribution-points` flag is off for this climber the standing comes back
// null and the shelf draws nothing. Until the first answer it draws nothing
// either, as the other late shelves do. Mounted only while the section is shown,
// so a hidden section reads nothing. Whether your account is private comes from
// your privacy settings, the read the Profile's top chrome already makes. A
// public account's shelf says "Shown on your profile" only with
// `visibleToOthers`, which the Profile passes once other climbers' profiles
// read your rung; until your settings answer it reads as a public account's.

import { memo, useCallback } from 'react';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import { trackProfileSectionTapped } from '../../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useContributionHistory, useContributionStanding } from '../../contributions/use-contribution-points';
import { ProfilePointsShelfView, type PointsShelfLook } from './ProfilePointsShelfView';

export type ProfilePointsShelfProps = {
  /** The signed-in climber: points are only ever their own. */
  userId: string;
  /** Stories pick the look; the Profile always ships `compact`. */
  look?: PointsShelfLook;
  /** Visitors can see your rung. Off until the public rung read ships. */
  visibleToOthers?: boolean;
};

export const ProfilePointsShelf = memo(function ProfilePointsShelf({
  userId,
  look = 'compact',
  visibleToOthers = false,
}: ProfilePointsShelfProps) {
  const router = useScopedRouter();
  const { data: standing } = useContributionStanding(userId);
  // Only the `recent` look shows history rows, so only it reads the first page.
  const { groups } = useContributionHistory(userId, look === 'recent');
  const isPrivate = usePrivacySettings().data?.isPrivate === true;
  const openPoints = useCallback(() => {
    trackProfileSectionTapped('points', 'self');
    router.push('/contributions');
  }, [router]);
  // A kept standing shows through a refetch; no answer yet, offline, failed or
  // flag off draws nothing.
  return (
    <ProfilePointsShelfView
      look={look}
      standing={standing}
      recentGroups={groups}
      isPrivate={isPrivate}
      visibleToOthers={visibleToOthers}
      onOpen={openPoints}
    />
  );
});
