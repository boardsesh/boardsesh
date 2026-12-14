// Another climber's Logbook opens only when their profile exists and lets the
// viewer see their activity, the same rule as their profile page
// (app/users/[userId]/index.tsx), with the same placards: offline, loading,
// could not load, no such climber, private.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { usePublicProfile } from '../../lib/graphql/hooks';
import { useProfilePrivacy } from '../../lib/graphql/hooks/use-privacy';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';

type LogbookVisibilityGateProps = {
  userId: string;
  /** The Logbook, drawn once the climber is known and visible. */
  children: ReactNode;
};

export function LogbookVisibilityGate({ userId, children }: LogbookVisibilityGateProps) {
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
      <View style={[styles.centred, background]}>
        <OfflineState reason={offlineQuery.reason} onRetry={retry} />
      </View>
    );
  }
  // `isLoading`, not `isPending`, for privacy: offline it pauses rather than
  // loading, and then the feed's own offline state speaks for the screen.
  if (publicProfile.isPending || profilePrivacy.isLoading) {
    return (
      <View style={[styles.centred, background]}>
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
