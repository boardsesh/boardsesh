// The Points section of another climber's profile (#8409), connected. Their
// rung and lifetime points come with their profile
// (`PublicUserProfile.contributionStanding`), so the shelf draws in the same
// pass as their name and the follower line. The compare sheet's "You" row is
// your own standing, the cache your Profile and Your points share; it is read
// only while their shelf draws, and left out when you are signed out or the
// server answers null for you.

import { memo, useCallback, useMemo } from 'react';
import { useProfile } from '../../../lib/graphql/hooks';
import { trackProfileSectionTapped } from '../../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useContributionStanding } from '../../contributions/use-contribution-points';
import { PublicPointsSection } from './PublicPointsSection';
import {
  publicRungOf,
  type CompareOwner,
  type CompareViewer,
  type PublicContributionStanding,
} from './public-points-model';

export type PublicProfilePointsProps = {
  /** Their standing from the profile read. Null or a rung under 1 draws nothing. */
  standing: PublicContributionStanding | null | undefined;
  owner: CompareOwner;
  /** The signed-in climber, for the sheet's "You" row; undefined when signed out. */
  viewerId: string | undefined;
};

export const PublicProfilePoints = memo(function PublicProfilePoints({
  standing,
  owner,
  viewerId,
}: PublicProfilePointsProps) {
  const router = useScopedRouter();
  const shown = publicRungOf(standing) !== null;
  const { data: viewerStanding } = useContributionStanding(viewerId, shown);
  const { data: viewerProfile } = useProfile({ enabled: shown && !!viewerId });
  const viewer = useMemo<CompareViewer | null>(
    () =>
      viewerId && viewerStanding
        ? {
            name: viewerProfile?.displayName ?? '',
            avatarUri: viewerProfile?.avatarUrl ?? null,
            standing: viewerStanding,
          }
        : null,
    [viewerId, viewerStanding, viewerProfile?.displayName, viewerProfile?.avatarUrl],
  );
  const trackTap = useCallback(() => trackProfileSectionTapped('points', 'other'), []);
  const openYourPoints = useCallback(() => {
    trackProfileSectionTapped('points', 'other');
    router.push('/contributions');
  }, [router]);
  if (!shown) {
    return null;
  }
  return (
    <PublicPointsSection
      standing={standing}
      owner={owner}
      viewer={viewer}
      onOpenYourPoints={openYourPoints}
      onSheetOpen={trackTap}
    />
  );
});
