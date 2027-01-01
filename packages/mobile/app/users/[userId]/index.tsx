import { useProfilePrivacy } from '../../../src/lib/graphql/hooks/use-privacy';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from '../../../src/components/Text';
import { Icon } from '../../../src/components/Icon';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { Button } from '../../../src/components/Button';
import { SegmentedControl } from '../../../src/components/SegmentedControl';
import { OfflineState } from '../../../src/components/OfflineState';
import { useOfflineQueryState } from '../../../src/hooks/use-offline-query-state';
import { PublicProfileHeaderBlock } from '../../../src/components/you/PublicProfileHeaderBlock';
import { useProfileHeaderActions } from '../../../src/components/profile/ProfileHeaderActions';
import { BlockedProfile } from '../../../src/components/user-blocks/BlockedProfile';
import { useProfileShareOptions } from '../../../src/hooks/use-profile-share-options';
import { ProgressTab } from '../../../src/components/you/ProgressTab';
import { SessionsTab } from '../../../src/components/you/SessionsTab';
import { LogbookTab } from '../../../src/components/you/LogbookTab';
import { ProfileClimbsTab } from '../../../src/components/you/ProfileClimbsTab';
import { trackProfileTabSwitch } from '../../../src/components/you/track-profile-tab-switch';
import { PrivateProfile, PublicProfileSummaryScreen } from '../../../src/components/profile/PublicProfileSummaryScreen';
import { useProfile, usePublicProfile, useYouProfileData } from '../../../src/lib/graphql/hooks';
import { useProfileSummaryChoice } from '../../../src/lib/profile-summary/use-profile-summary-choice';
import { useIsBlocked } from '../../../src/lib/user-blocks/use-blocked-users';
import { useTheme } from '../../../src/providers/theme-provider';
import { spacing } from '../../../src/theme/tokens';

type ProfileSection = 'progress' | 'sessions' | 'logbook' | 'climbs';

/**
 * A climber's profile: the one-scroll Profile behind the `profile-summary` flag (#8682), else the
 * sub-tabs. Like the Profile tab, a launch draws the one it drew last until the flags answer.
 */
export default function PublicProfileRoute() {
  const { userId } = useLocalSearchParams<{ userId: string | string[] }>();
  const profileSummary = useProfileSummaryChoice();
  if (profileSummary) {
    return <PublicProfileSummaryScreen userId={typeof userId === 'string' ? userId : undefined} />;
  }
  return <PublicProfileScreen />;
}

function PublicProfileScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const navigation = useNavigation();

  const { data: currentProfile } = useProfile();
  const currentUserId = currentProfile?.id;
  const isSelf = !!currentUserId && currentUserId === userId;

  const publicProfile = usePublicProfile(userId);
  const profilePrivacy = useProfilePrivacy(userId);

  const [activeSection, setActiveSection] = useState<ProfileSection>('progress');

  const profile = publicProfile.data ? { ...publicProfile.data, ...profilePrivacy.data } : publicProfile.data;
  const displayName = profile?.displayName || t('mobile.unknownName');
  const profileShare = useProfileShareOptions({
    userId: !publicProfile.isPending && !publicProfile.isError ? profile?.id : undefined,
    displayName: profile?.displayName,
    isPrivate: profile?.isPrivate,
  });

  const { headerRight, sheet } = useProfileHeaderActions({
    profile: profile ?? undefined,
    viewerId: currentUserId,
    share: profileShare,
  });
  const isBlocked = useIsBlocked(userId);
  const showActivity = profile && profilePrivacy.data?.canViewActivity === true && !isBlocked;
  const youData = useYouProfileData(showActivity ? userId : undefined);

  // Drive the native stack header (back chevron + title). Set once the name
  // resolves so a long display name folds into the compact bar on iOS.
  useEffect(() => {
    navigation.setOptions({
      headerShown: true,
      // Opaque (not the app's translucent push header) so the in-body avatar/name
      // block lays out below the bar instead of scrolling under it.
      headerTransparent: false,
      headerBlurEffect: undefined,
      title: profile ? displayName : t('mobile.profile.title'),
      headerRight,
    });
  }, [navigation, profile, displayName, t, headerRight]);

  // instagramUrl rides the publicProfile query once PR #2902 (backend) merges to
  // main; until then it resolves to null and the chip stays hidden. The cast is a
  // forward-compat shim — drop it for `profile.instagramUrl` after syncing main.
  const instagramUrl = useMemo(
    () => (profile as unknown as { instagramUrl?: string | null } | undefined)?.instagramUrl ?? null,
    [profile],
  );

  const sectionOptions = useMemo(
    () => [
      { key: 'progress' as const, label: t('tabs.progress') },
      { key: 'sessions' as const, label: t('tabs.sessions') },
      { key: 'logbook' as const, label: t('tabs.logbook') },
      { key: 'climbs' as const, label: t('tabs.climbs') },
    ],
    [t],
  );

  const handleSelectSection = useCallback(
    (next: ProfileSection) => {
      trackProfileTabSwitch(activeSection, next, isSelf);
      setActiveSection(next);
    },
    [activeSection, isSelf],
  );

  const handleRetry = useCallback(() => {
    void publicProfile.refetch();
    void profilePrivacy.refetch();
  }, [publicProfile, profilePrivacy]);

  // Placed BEFORE the spinner, not merely before the error block: with
  // `networkMode: 'offlineFirst'` a profile query that cannot reach anything
  // PAUSES rather than failing, so `isPending` stays true forever and this
  // screen would spin for good. `fetchStatus` is the honest signal, and the
  // placard names which side is down.
  // Having the profile name is not enough to render activity while its privacy read is paused.
  const offlineQuery = useOfflineQueryState(publicProfile.data ? profilePrivacy : publicProfile);

  const page = () => {
    if (offlineQuery.isBlocked && offlineQuery.reason) {
      return (
        <View style={[styles.centered, { backgroundColor: systemColors.groupedBackground }]}>
          <OfflineState reason={offlineQuery.reason} onRetry={handleRetry} />
        </View>
      );
    }

    // Somebody they blocked looks private here until we know, and a private profile offers Follow.
    if (
      publicProfile.isPending ||
      profilePrivacy.isLoading ||
      (profile?.canViewActivity === false && isBlocked === undefined)
    ) {
      return (
        <View style={[styles.centered, { backgroundColor: systemColors.groupedBackground }]}>
          <ActivityIndicator size="large" />
        </View>
      );
    }

    if (publicProfile.isError || (publicProfile.data && typeof profilePrivacy.data?.canViewActivity !== 'boolean')) {
      return (
        <View style={[styles.centered, { backgroundColor: systemColors.groupedBackground }]}>
          <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
          <Text variant="headline" style={styles.stateTitle}>
            {t('mobile.profile.errorTitle')}
          </Text>
          <View style={styles.stateCta}>
            <Button title={t('mobile.social.retry')} onPress={handleRetry} />
          </View>
        </View>
      );
    }

    if (!profile) {
      return (
        <View style={[styles.centered, { backgroundColor: systemColors.groupedBackground }]}>
          <Icon name="people" size={48} color={systemColors.tertiaryLabel} />
          <Text variant="headline" style={styles.stateTitle}>
            {t('mobile.profile.notFoundTitle')}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.stateBody}>
            {t('mobile.profile.notFoundBody')}
          </Text>
        </View>
      );
    }

    if (isBlocked) {
      return <BlockedProfile profile={profile} />;
    }

    if (profile.canViewActivity === false) {
      return <PrivateProfile profile={profile} viewerId={currentUserId} showPublicVideos />;
    }

    return (
      <View style={[styles.flex, { backgroundColor: systemColors.groupedBackground }]}>
        <PublicProfileHeaderBlock profile={profile} instagramUrl={instagramUrl} currentUserId={currentUserId} />

        <View style={styles.segmentWrap}>
          <SegmentedControl
            options={sectionOptions}
            selectedKey={activeSection}
            onSelect={handleSelectSection}
            trackColor={systemColors.fill}
            accessibilityLabel={displayName}
          />
        </View>

        <View style={styles.flex}>
          {activeSection === 'progress' ? (
            <ProgressTab data={youData} topInset={0} userId={userId} isOwnProfile={isSelf} />
          ) : null}
          {activeSection === 'sessions' ? <SessionsTab userId={userId} topInset={0} /> : null}
          {/* Keyed on ownership: `isSelf` turns true only once your own profile
              loads, and the Logbook saves its filters only on your own logbook,
              so the flip remounts it rather than switching persistence mid-life. */}
          {activeSection === 'logbook' ? (
            <LogbookTab key={isSelf ? 'own' : 'other'} userId={userId} topInset={0} viewerIsOwner={isSelf} />
          ) : null}
          {activeSection === 'climbs' ? <ProfileClimbsTab userId={userId} topInset={0} /> : null}
        </View>
      </View>
    );
  };
  return (
    <>
      {page()}
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[8],
  },
  segmentWrap: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateBody: {
    textAlign: 'center',
  },
  stateCta: {
    marginTop: spacing[4],
  },
});
