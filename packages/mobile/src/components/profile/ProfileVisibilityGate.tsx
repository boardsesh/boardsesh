// Another climber's profile numbers open only when their profile exists and lets the viewer see their
// activity: the rule of their profile page (app/users/[userId]/index.tsx), with the same placards
// (offline, loading, could not load, no such climber, private). The logbook screen on #8706 has the
// same gate as `LogbookVisibilityGate`; fold the two into this one when both are on main.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { useProfilePrivacy } from '../../lib/graphql/hooks/use-privacy';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';

type ProfileVisibilityGateProps = {
  userId: string;
  /** Drawn, and so allowed to ask for anything, only once the climber is known and visible. */
  children: ReactNode;
};

export function ProfileVisibilityGate({ userId, children }: ProfileVisibilityGateProps) {
  const { t } = useTranslation('you');
  const { t: tSettings } = useTranslation('settings');
  const { systemColors } = useTheme();
  const publicProfile = usePublicProfile(userId);
  const profilePrivacy = useProfilePrivacy(userId);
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
  // `isLoading`, not `isPending`, for privacy: offline it pauses rather than loading.
  if (publicProfile.isPending || profilePrivacy.isLoading) {
    return (
      <View style={[styles.centred, background]} testID="profile-visibility-loading">
        <ActivityIndicator size="large" />
      </View>
    );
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
  if (profilePrivacy.data?.canViewActivity === false) {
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
