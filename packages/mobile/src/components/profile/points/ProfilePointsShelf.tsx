// The Points section of your own Profile (#8409), connected. It reads the same
// standing as the drawer's row and the Your points screen (one cache entry),
// so the screen opens warm. The gate is the server's: while the
// `contribution-points` flag is off for this climber the standing comes back
// null and the shelf draws nothing. Until the first answer it draws a still
// placeholder only when this phone's last answer had points
// (`points-shelf-memory`), so the late answer does not push the shelves below
// it down; anyone else gets nothing until a standing arrives, as the other late
// shelves do. Mounted only while the section is shown, so a hidden section
// reads nothing. Whether your account is private comes from your privacy
// settings, which the Profile starts reading alongside the standing. The shelf
// waits for that answer too, so "Only you see this" never arrives a moment
// after the row and pushes the shelves below it down; a failed or offline read
// draws the row as a public account's. A public account's shelf says "Shown on
// your profile" only with `visibleToOthers`, which the Profile passes once
// other climbers' profiles read your rung.

import { memo, useCallback, useEffect, useState } from 'react';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import {
  readPointsShelfHadStanding,
  rememberPointsShelfHadStanding,
} from '../../../lib/profile-summary/points-shelf-memory';
import { trackProfileSectionTapped } from '../../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useContributionStanding } from '../../contributions/use-contribution-points';
import { ProfilePointsShelfView } from './ProfilePointsShelfView';

export type ProfilePointsShelfProps = {
  /** The signed-in climber: this shelf reads your own standing. */
  userId: string;
  /** Visitors can see your rung. Off until the public rung read ships. */
  visibleToOthers?: boolean;
};

export const ProfilePointsShelf = memo(function ProfilePointsShelf({
  userId,
  visibleToOthers = false,
}: ProfilePointsShelfProps) {
  const router = useScopedRouter();
  const { data: standing, isFetching } = useContributionStanding(userId);
  // Read once on mount: it only decides what draws before the first answer.
  const [hadStanding] = useState(readPointsShelfHadStanding);
  // Undefined until an answer; then whether it had points to show.
  const answeredWithStanding = standing === undefined ? undefined : standing !== null;
  useEffect(() => {
    if (answeredWithStanding !== undefined) {
      rememberPointsShelfHadStanding(answeredWithStanding);
    }
  }, [answeredWithStanding]);
  const privacy = usePrivacySettings();
  const isPrivate = privacy.data?.isPrivate === true;
  // No settings yet and a read under way: the caption is not known.
  const awaitingPrivacy = privacy.data === undefined && privacy.isFetching;
  const openPoints = useCallback(() => {
    trackProfileSectionTapped('points', 'self');
    router.push('/contributions');
  }, [router]);
  // A kept standing shows through a refetch. Before the first answer only a
  // climber who had points last time sees the placeholder; offline (the read
  // waits, not fetching), failed or flag off draws nothing. A standing that
  // answered before the settings is held back the same way until they do.
  const standingPending = standing === undefined && isFetching;
  const heldForPrivacy = standing != null && awaitingPrivacy;
  const loading = (standingPending || heldForPrivacy) && hadStanding;
  return (
    <ProfilePointsShelfView
      standing={heldForPrivacy ? undefined : standing}
      loading={loading}
      isPrivate={isPrivate}
      visibleToOthers={visibleToOthers}
      onOpen={openPoints}
    />
  );
});
