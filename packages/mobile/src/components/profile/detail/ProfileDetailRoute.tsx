import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import {
  parseProfileDetailKind,
  parseProfileDetailScope,
  parseProfileDetailSetup,
  type ProfileDetailRouteParams,
} from '../../../lib/profile-summary/detail-route';
import { useProfileSummaryChoice } from '../../../lib/profile-summary/use-profile-summary-choice';
import { useScopedRouter } from '../../../lib/routing/scoped-navigation';
import { useFeatureFlagsResolved } from '../../../providers/feature-flags-provider';
import { useTheme } from '../../../providers/theme-provider';
import { EmptyState } from '../../EmptyState';
import { ReadableColumn } from '../../ReadableColumn';
import { ProfileVisibilityGate } from '../ProfileVisibilityGate';
import { useProfileOwnership } from '../use-profile-ownership';
import { BenchmarksDetailScreen } from './BenchmarksDetailScreen';
import { ProfileDetailScreen } from './ProfileDetailScreen';
import { ProfileDetailSkeleton } from './ProfileDetailSkeleton';
import { useDetailTitle } from './use-detail-title';

/**
 * The pushed screen's route body: validates the params, titles the header, and decides whose numbers
 * these are before it asks for any. Behind the `profile-summary` flag: with it off, a link to a detail
 * screen (an old build's, a shared one) replaces itself with the climber's profile once the flags are
 * final, so nobody lands on a screen the Profile does not link to. Someone else's numbers follow their
 * profile's privacy; your own always open.
 */
export function ProfileDetailRoute() {
  const params = useLocalSearchParams<ProfileDetailRouteParams>();
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const navigation = useNavigation();
  const router = useScopedRouter();
  // The Profile this launch draws (`useProfileSummaryChoice`), so the detail never disagrees with it.
  const enabled = useProfileSummaryChoice();
  const flagsResolved = useFeatureFlagsResolved();

  const kind = parseProfileDetailKind(params.kind);
  const userId = Array.isArray(params.userId) ? params.userId[0] : params.userId;
  // Read once: the screen describes the scope it was opened with.
  const [scope] = useState(() => parseProfileDetailScope(params));
  const [setup] = useState(() => parseProfileDetailSetup(params));
  const { known, own } = useProfileOwnership(userId);

  const title = useDetailTitle(kind, setup?.boardType ?? scope.boardType);
  useEffect(() => {
    // An opaque bar, like the other pushed profile screens: the page lays out below it.
    navigation.setOptions({ headerShown: true, headerTransparent: false, headerBlurEffect: undefined, title });
  }, [navigation, title]);

  const leaveForProfile = !enabled && flagsResolved && !!userId;
  useEffect(() => {
    if (leaveForProfile && userId) {
      router.replace({ pathname: '/users/[userId]', params: { userId } });
    }
  }, [leaveForProfile, userId, router]);

  const renderBody = () => {
    if (!userId) {
      return <EmptyState size="screen" title={t('mobile.profile.errorTitle')} />;
    }
    // Flag off: nothing is asked for, and the profile replaces this once the flags are final.
    if (!enabled) {
      return <ProfileDetailSkeleton />;
    }
    if (!kind) {
      return <EmptyState size="screen" title={t('mobile.profile.errorTitle')} />;
    }
    if (!known) {
      return <ProfileDetailSkeleton />;
    }
    // Keyed on ownership: the screen reads its mode once per mount, so a late flip remounts it.
    // Benchmarks reads its own query; the server applies the same privacy rules either way.
    const screen =
      kind === 'benchmarks' ? (
        <BenchmarksDetailScreen
          key={own ? 'own' : 'other'}
          userId={userId}
          scope={scope}
          initialSetup={setup}
          isSelf={own}
        />
      ) : (
        <ProfileDetailScreen
          key={own ? 'own' : 'other'}
          kind={kind}
          userId={userId}
          mode={own ? 'self' : 'other'}
          scope={scope}
        />
      );
    return own ? screen : <ProfileVisibilityGate userId={userId}>{screen}</ProfileVisibilityGate>;
  };

  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>{renderBody()}</ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
