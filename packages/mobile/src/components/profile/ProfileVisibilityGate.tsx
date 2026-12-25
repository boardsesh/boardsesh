// Another climber's profile, its detail screens and their Logbook open only when the profile exists and
// lets the viewer see their activity, each with the same placards: offline, loading, could not load, no
// such climber, private, blocked. One gate for all of them, so they can never disagree about who sees what.

import type { PublicUserProfile } from '@boardsesh/shared-schema';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { useProfilePrivacy } from '../../lib/graphql/hooks/use-privacy';
import { useIsBlocked } from '../../lib/user-blocks/use-blocked-users';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { BlockedProfile } from '../user-blocks/BlockedProfile';

type ProfileVisibilityGateProps = {
  userId: string;
  /** Drawn, and so allowed to ask for anything, only once the climber is known and visible. */
  children: ReactNode;
  /** What shows while the profile loads; a spinner by default. */
  loading?: ReactNode;
  /**
   * The private placard. The profile page passes one with the climber's name and Request to follow, so a
   * private profile can still be asked for; the screens under it keep the plain lock.
   */
  renderPrivate?: (profile: PublicUserProfile) => ReactNode;
};

export function ProfileVisibilityGate({ userId, children, loading, renderPrivate }: ProfileVisibilityGateProps) {
  const { t } = useTranslation('you');
  const { t: tSettings } = useTranslation('settings');
  const { systemColors } = useTheme();
  const publicProfile = usePublicProfile(userId);
  const profilePrivacy = useProfilePrivacy(userId);
  const isBlocked = useIsBlocked(userId);
  // Before the spinner: offline, a paused query stays pending for good.
  const offlineQuery = useOfflineQueryState({
    status: publicProfile.status,
    fetchStatus: publicProfile.fetchStatus,
    data: publicProfile.data,
  });
  const retry = () => {
    void publicProfile.refetch();
    void profilePrivacy.refetch();
  };
  const background = { backgroundColor: systemColors.background };

  if (offlineQuery.isBlocked && offlineQuery.reason) {
    return (
      <View style={[styles.centred, background]} testID="profile-visibility-offline">
        <OfflineState reason={offlineQuery.reason} onRetry={retry} />
      </View>
    );
  }
  const waiting = loading ?? (
    <View style={[styles.centred, background]} testID="profile-visibility-loading">
      <ActivityIndicator size="large" />
    </View>
  );
  // `isLoading`, not `isPending`, for privacy: offline it pauses rather than loading.
  if (publicProfile.isPending || profilePrivacy.isLoading) {
    return waiting;
  }
  if (publicProfile.isError) {
    return (
      <View style={[styles.fill, background]}>
        <EmptyState
          size="screen"
          icon="error"
          title={t('mobile.profile.errorTitle')}
          actions={<Button title={t('mobile.social.retry')} onPress={retry} />}
        />
      </View>
    );
  }
  if (!publicProfile.data) {
    return (
      <View style={[styles.fill, background]}>
        <EmptyState
          size="screen"
          icon="people"
          title={t('mobile.profile.notFoundTitle')}
          body={t('mobile.profile.notFoundBody')}
        />
      </View>
    );
  }
  // The privacy read is the fresher answer (it follows the viewer's privacy revision); the profile's own
  // flag stands in when it has none, so a failed privacy read never opens a private profile.
  const profile: PublicUserProfile = { ...publicProfile.data, ...profilePrivacy.data };
  // Before the lock, which would offer to follow them. It counts at once, the profile's own answer comes later.
  if (isBlocked) {
    return <BlockedProfile profile={profile} />;
  }
  if (profile.canViewActivity === false) {
    // Somebody they blocked looks private here until we know.
    if (isBlocked === undefined) {
      return waiting;
    }
    if (renderPrivate) {
      return renderPrivate(profile);
    }
    return (
      <View style={[styles.fill, background]}>
        <EmptyState
          size="screen"
          icon="lock"
          title={tSettings('privacy.privateAccount')}
          body={tSettings('privacy.privateProfile')}
        />
      </View>
    );
  }
  return children;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  centred: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
});
