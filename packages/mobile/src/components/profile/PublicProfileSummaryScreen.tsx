import type { PublicUserProfile } from '@boardsesh/shared-schema';
import { useNavigation } from 'expo-router';
import { useCallback, useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useProfileShareOptions } from '../../hooks/use-profile-share-options';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { useProfilePrivacy } from '../../lib/graphql/hooks/use-privacy';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { HIDDEN_HEADER_TITLE_STYLE } from '../chrome/hidden-header-title';
import { EmptyState } from '../EmptyState';
import { ReadableColumn } from '../ReadableColumn';
import { ProfileBetaShelf } from '../you/ProfileBetaShelf';
import { PublicProfileHeaderBlock } from '../you/PublicProfileHeaderBlock';
import { useProfileHeaderActions } from './ProfileHeaderActions';
import { ProfileScreen } from './ProfileScreen';
import { ProfileSummarySkeleton } from './ProfileSummarySkeleton';
import { ProfileVisibilityGate } from './ProfileVisibilityGate';
import { useProfileOwnership } from './use-profile-ownership';

/**
 * A climber's profile pushed from anywhere (`/users/[userId]`), as the one-scroll Profile (#8682): the
 * same page as your own tab, with their name, avatar and Follow at the top of the hero. The bar carries
 * Share, ⋯ on anybody else's, and no title: the hero names them, so nothing is said twice, and the back
 * menu still reads the name. Your own profile opened this way is your own page; anyone else's follows their privacy, and a
 * private one keeps its name and Request to follow over the lock.
 */
export function PublicProfileSummaryScreen({ userId }: { userId: string | undefined }) {
  const { systemColors } = useTheme();
  const nativeRootHeader = useNativeRootHeader();
  const { known, own, viewerId } = useProfileOwnership(userId);
  const headerSheet = usePublicProfileHeader(userId, viewerId);

  const renderPrivate = useCallback(
    (profile: PublicUserProfile) => <PrivateProfile profile={profile} viewerId={viewerId} showPublicVideos />,
    [viewerId],
  );
  const skeleton = <ProfileSummarySkeleton topInset={0} nativeRootHeader={nativeRootHeader} />;

  const renderBody = () => {
    if (!userId || !known) {
      return skeleton;
    }
    // Keyed on ownership: the page reads its mode once, so a late flip remounts it.
    if (own) {
      return <ProfileScreen key="own" userId={userId} mode="self" identityInHero topInset={0} />;
    }
    return (
      <ProfileVisibilityGate userId={userId} loading={skeleton} renderPrivate={renderPrivate}>
        <ProfileScreen key="other" userId={userId} mode="other" currentUserId={viewerId} topInset={0} />
      </ProfileVisibilityGate>
    );
  };

  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>{renderBody()}</ReadableColumn>
      {headerSheet}
    </View>
  );
}

/** An opaque bar, like the other pushed profile screens: the page lays out below it. Returns what its ⋯ opens. */
function usePublicProfileHeader(userId: string | undefined, viewerId: string | undefined): ReactNode {
  const { t } = useTranslation('you');
  const navigation = useNavigation();
  const publicProfile = usePublicProfile(userId);
  // An empty id asks for nothing (`enabled: !!userId`).
  const profilePrivacy = useProfilePrivacy(userId ?? '');
  // Keyed on the id: a name shows only once this climber's own profile has answered.
  const profile = publicProfile.data ? { ...publicProfile.data, ...profilePrivacy.data } : undefined;
  const share = useProfileShareOptions({
    userId: !publicProfile.isPending && !publicProfile.isError ? profile?.id : undefined,
    displayName: profile?.displayName,
    isPrivate: profile?.isPrivate,
  });
  const { headerRight, sheet } = useProfileHeaderActions({ profile, viewerId, share });
  const title = profile?.displayName || t('mobile.profile.title');

  useEffect(() => {
    navigation.setOptions({
      headerShown: true,
      headerTransparent: false,
      headerBlurEffect: undefined,
      title,
      headerTitleStyle: HIDDEN_HEADER_TITLE_STYLE,
      headerRight,
    });
  }, [navigation, title, headerRight]);
  // The tabbed profile that may replace this one (the flag turned off) sets no title style of its own.
  useEffect(() => () => navigation.setOptions({ headerTitleStyle: undefined }), [navigation]);
  return sheet;
}

type PrivateProfileProps = {
  profile: PublicUserProfile;
  viewerId: string | undefined;
  /**
   * Under a floating header (the Profile tab's own chrome, as in the stories), the space it covers
   * and whether UIKit's large-title bar tracks this scroll view. A pushed profile's opaque bar
   * needs neither.
   */
  topInset?: number;
  nativeRootHeader?: boolean;
  showPublicVideos?: boolean;
};

/** Their name and Request to follow, over the lock: a private profile can still be asked for. */
export function PrivateProfile({
  profile,
  viewerId,
  topInset = 0,
  nativeRootHeader = false,
  showPublicVideos = false,
}: PrivateProfileProps) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  return (
    <ScrollView
      style={{ backgroundColor: systemColors.background }}
      contentInsetAdjustmentBehavior={nativeRootHeader ? 'automatic' : 'never'}
      contentContainerStyle={[styles.privateContent, { paddingTop: topInset }]}
      testID="public-profile-private"
    >
      <PublicProfileHeaderBlock profile={profile} instagramUrl={null} currentUserId={viewerId} />
      <EmptyState size="section" icon="lock" title={t('privacy.privateAccount')} body={t('privacy.privateProfile')} />
      {showPublicVideos && profile.isPrivate && (
        <ProfileBetaShelf key={JSON.stringify([profile.id, viewerId])} userId={profile.id} restrictedProfile />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  privateContent: { paddingBottom: spacing[8] },
});
