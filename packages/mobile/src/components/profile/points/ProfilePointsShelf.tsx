// The Points section of your own Profile (#8409), connected, and the way in to
// the Your points screen. It reads the same standing as that screen (one cache
// entry), so the screen opens warm. The gate is the server's: while the
// `contribution-points` flag is off for this climber the standing comes back
// null and the shelf draws nothing. Until the first answer it draws a still
// placeholder only when this phone's last answer had points
// (`points-shelf-memory`), so the late answer does not push the shelves below
// it down; anyone else gets nothing until a standing arrives, as the other late
// shelves do. The placeholder belongs to the first attempt of a read that can
// still answer: never while the app is offline, and gone for good once that
// attempt fails, so a retry or a reconnect refetch never brings it back. Mounted only while the section is shown, so a hidden section
// reads nothing. Whether your account is private comes from your privacy
// settings, read by your id from mount (the Profile starts the same read
// alongside the standing). Until those settings first answer, the caption
// follows the last answer this phone kept, so the placeholder already carries
// "Only you see this" and the caption never arrives a line late. A standing
// that answers before the settings waits for them only until that first answer
// or failure; a later refetch never hides a drawn row again. A failed or
// offline read draws the caption this phone kept, public when none was. A
// public account's shelf says "Shown on your profile" when the standing says
// other climbers' profiles show your rung (`shownOnProfile`). The placeholder
// takes that from the standing held back for your settings, else from the last
// answer this phone kept, so that caption never arrives a line late either.

import { memo, useCallback, useEffect, useState } from 'react';
import { selectEffectiveOffline, useConnectivityField } from '../../../lib/connectivity/use-connectivity';
import { usePrivacySettings } from '../../../lib/graphql/hooks/use-privacy';
import {
  readPointsShelfHadStanding,
  readPointsShelfWasPrivate,
  readPointsShelfWasShownOnProfile,
  rememberPointsShelfHadStanding,
  rememberPointsShelfWasPrivate,
  rememberPointsShelfWasShownOnProfile,
} from '../../../lib/profile-summary/points-shelf-memory';
import { trackProfileSectionTapped } from '../../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useContributionStanding } from '../../contributions/use-contribution-points';
import { ProfilePointsShelfView } from './ProfilePointsShelfView';

export type ProfilePointsShelfProps = {
  /** The signed-in climber: this shelf reads your own standing. */
  userId: string;
};

export const ProfilePointsShelf = memo(function ProfilePointsShelf({ userId }: ProfilePointsShelfProps) {
  const router = useScopedRouter();
  const { data: standing, status, fetchStatus, failureCount } = useContributionStanding(userId);
  const effectiveOffline = useConnectivityField(selectEffectiveOffline);
  // The app's queries are `offlineFirst`: the first attempt always runs, even
  // offline, and every refetch of an unanswered read starts again at pending
  // with no failures. So latch: once the first attempt answers or fails, no
  // later attempt draws the placeholder.
  const firstAttemptSettled = status !== 'pending' || failureCount > 0;
  const [firstAttemptSpent, setFirstAttemptSpent] = useState(firstAttemptSettled);
  if (firstAttemptSettled && !firstAttemptSpent) {
    setFirstAttemptSpent(true);
  }
  // Read once on mount: it only decides what draws before the first answer.
  const [hadStanding] = useState(readPointsShelfHadStanding);
  // Undefined until an answer; then whether it had points to show.
  const answeredWithStanding = standing === undefined ? undefined : standing !== null;
  useEffect(() => {
    if (answeredWithStanding !== undefined) {
      rememberPointsShelfHadStanding(answeredWithStanding);
    }
  }, [answeredWithStanding]);
  // Read once on mount: it captions a public account's placeholder.
  const [wasShownOnProfile] = useState(readPointsShelfWasShownOnProfile);
  // Undefined until a standing with points answers.
  const answeredShownOnProfile = standing?.shownOnProfile;
  useEffect(() => {
    if (answeredShownOnProfile !== undefined) {
      rememberPointsShelfWasShownOnProfile(answeredShownOnProfile);
    }
  }, [answeredShownOnProfile]);
  const privacy = usePrivacySettings({ userId });
  // Read once on mount: it captions the shelf until your settings answer.
  const [wasPrivate] = useState(readPointsShelfWasPrivate);
  const answeredPrivate = privacy.data?.isPrivate;
  useEffect(() => {
    if (answeredPrivate !== undefined) {
      rememberPointsShelfWasPrivate(answeredPrivate);
    }
  }, [answeredPrivate]);
  const isPrivate = answeredPrivate ?? wasPrivate;
  // Only before the first answer or failure. A refetch of a read that failed goes
  // back to pending (TanStack Query clears the error on every fetch of a query
  // with no data), so `isPending` alone would hide a drawn row on every app
  // foreground; `isFetched` stays true once any attempt has settled.
  const awaitingPrivacy = privacy.isPending && !privacy.isFetched && privacy.fetchStatus === 'fetching';
  const openPoints = useCallback(() => {
    trackProfileSectionTapped('points', 'self');
    router.push('/contributions');
  }, [router]);
  // A kept standing shows through a refetch. Before the first answer only a
  // climber who had points last time sees the placeholder, and only while that
  // first attempt runs online; offline, failed or flag off draws nothing. A
  // standing that answered before the settings is held back the same way until
  // they do.
  const standingPending =
    standing === undefined &&
    fetchStatus === 'fetching' &&
    !firstAttemptSettled &&
    !firstAttemptSpent &&
    !effectiveOffline;
  const heldForPrivacy = standing != null && awaitingPrivacy;
  const loading = (standingPending || heldForPrivacy) && hadStanding;
  return (
    <ProfilePointsShelfView
      standing={heldForPrivacy ? undefined : standing}
      loading={loading}
      isPrivate={isPrivate}
      placeholderShownOnProfile={answeredShownOnProfile ?? wasShownOnProfile}
      onOpen={openPoints}
    />
  );
});
