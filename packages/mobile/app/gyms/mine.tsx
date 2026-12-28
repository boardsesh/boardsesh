import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import { useFollowedMyGyms, useManagedMyGyms } from '../../src/lib/graphql/hooks';
import { useAuth } from '../../src/providers/auth-provider';
import { useStoredUserId } from '../../src/hooks/use-current-user-id';
import { useTheme } from '../../src/providers/theme-provider';
import { useToast } from '../../src/providers/toast-provider';
import { useStackScreenOptions } from '../../src/hooks/use-stack-screen-options';
import { useSetting } from '../../src/settings';
import { hapticSelection } from '../../src/lib/haptics';
import { openValidatedUrl } from '../../src/lib/open-external-link';
import { WEB_BASE_URL } from '../../src/lib/env';
import { buildGymManageUrl } from '../../src/lib/gym-manage-url';
import { Text } from '../../src/components/Text';
import { SectionHeader } from '../../src/components/SectionHeader';
import { Icon } from '../../src/components/Icon';
import { Button } from '../../src/components/Button';
import { PressableSurface } from '../../src/components/PressableSurface';
import { ActivityIndicator } from '../../src/components/ActivityIndicator';
import { OfflineState } from '../../src/components/OfflineState';
import { useOfflineQueryState } from '../../src/hooks/use-offline-query-state';
import { MyGymRow } from '../../src/components/gym-directory/MyGymRow';
import {
  buildYourGymsItems,
  yourGymsHasGyms,
  yourGymsItemKey,
  yourGymsItemType,
  type YourGymsItem,
  type YourGymsSection,
} from '../../src/components/gym-directory/your-gyms-list';
import { gymPageHref } from '../../src/components/gym-page/gym-page-route';
import { useOpenGymFinder } from '../../src/lib/gym-map/use-full-screen-gym-map';
import { spacing, borderRadius } from '../../src/theme/tokens';

/**
 * "Your gyms", reached from the account drawer: the gyms you run, then the gyms
 * you follow, each gym once (`buildYourGymsItems`). Two `myGyms` reads, each with
 * its own "Show more gyms". A run row opens the gym's page, and staff have
 * separate actions for analytics and the web kiosk/TV console; a followed row
 * opens the gym's page. Following or unfollowing on the gym page invalidates
 * `['myGyms']`, so this list catches up. The empty state routes to the wall
 * finder, where following and claiming a gym live.
 *
 * A plain pushed route (not a modal): it's a destination with its own header, and
 * a modal over the iOS 26 native tab bar is the wrong surface here.
 */

export default function MyGymsScreen() {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const screenOptions = useStackScreenOptions();
  const [kioskHintSeen, setKioskHintSeen] = useSetting('kioskHintSeen');

  const auth = useAuth();
  const { userId, isLoading: isLoadingViewer } = useStoredUserId(auth.isAuthenticated);
  const currentUserId = auth.isAuthenticated && !auth.isLoading ? userId : undefined;
  const myGymsQuery = useManagedMyGyms(currentUserId);
  const followedQuery = useFollowedMyGyms(currentUserId);
  const { data: connection, refetch } = myGymsQuery;
  const { data: followedConnection, refetch: refetchFollowed } = followedQuery;
  // A read that failed before holding anything: Try again in its own section, or
  // the screen's error state when no gym shows at all.
  const runFailed = myGymsQuery.isError && !connection;
  const followedFailed = followedQuery.isError && !followedConnection;
  // A read paused offline with nothing cached gets the same Try again row, so its
  // section isn't silently missing while the other one shows gyms.
  const runUnavailable = runFailed || (myGymsQuery.fetchStatus === 'paused' && !connection);
  const followedUnavailable = followedFailed || (followedQuery.fetchStatus === 'paused' && !followedConnection);
  // Offline a read pauses rather than failing: with nothing cached, the placard
  // shows instead of an empty or error state.
  const offline = useOfflineQueryState(myGymsQuery);
  const followedOffline = useOfflineQueryState(followedQuery);

  const items = useMemo(
    () =>
      currentUserId
        ? buildYourGymsItems(
            { pages: connection?.pages, hasMore: myGymsQuery.hasNextPage, failed: runUnavailable },
            { pages: followedConnection?.pages, hasMore: followedQuery.hasNextPage, failed: followedUnavailable },
            currentUserId,
          )
        : [],
    [
      connection,
      followedConnection,
      myGymsQuery.hasNextPage,
      followedQuery.hasNextPage,
      runUnavailable,
      followedUnavailable,
      currentUserId,
    ],
  );
  const hasGyms = yourGymsHasGyms(items);
  const hasRunGyms = items.some((item) => item.kind === 'gym' && item.section === 'run');
  // A slow followed read never hides a ready run list; it holds the screen only
  // while there is nothing else to show.
  const isLoading = myGymsQuery.isLoading || (followedQuery.isLoading && !hasRunGyms);
  // The full-screen placard only when no gym shows at all: a blocked read (paused
  // or failed with nothing cached) beside a usable list is its section's Try again.
  // A cached empty run list with the followed read paused is not "No gyms yet".
  const runPlacardReason = !hasGyms && offline.isBlocked ? offline.reason : null;
  const followedPausedEmpty = !hasGyms && !followedFailed && followedOffline.isBlocked;
  const followedPlacardReason = followedPausedEmpty ? followedOffline.reason : null;
  const placardReason = runPlacardReason ?? followedPlacardReason;
  const retryAll = useCallback(() => {
    void refetch();
    void refetchFollowed();
  }, [refetch, refetchFollowed]);

  // Memoized (stable identity) so it doesn't defeat MyGymRow's memo on every
  // parent render; `t` only changes on a locale switch.
  const roleLabels = useMemo(
    () => ({
      owner: t('mobile.myGyms.roleOwner'),
      admin: t('mobile.gymGrant.roles.admin'),
      editor: t('mobile.gymGrant.roles.editor'),
      member: t('mobile.gymGrant.roles.member'),
    }),
    [t],
  );

  const header = (
    <Stack.Screen options={{ ...screenOptions, title: t('mobile.myGyms.screenTitle'), headerShown: true }} />
  );

  const openGym = useCallback(
    (gym: Gym) => {
      hapticSelection();
      router.push(gymPageHref(gym.uuid));
    },
    [router],
  );

  const openAnalytics = useCallback(
    (gym: Gym) => {
      hapticSelection();
      router.push({ pathname: '/gyms/analytics', params: { gymUuid: gym.uuid } });
    },
    [router],
  );

  const manageKiosks = useCallback(
    async (gym: Gym) => {
      // Prefer the slug, fall back to the uuid: the web manage route resolves
      // either, so a slugless legacy gym still opens its kiosk setup. Only a gym
      // with neither (a data-corruption edge — uuid is normally always present)
      // is genuinely unmanageable.
      const slugOrUuid = gym.slug ?? gym.uuid;
      if (!slugOrUuid) {
        showToast(t('mobile.myGyms.manageUnavailable'), 'error');
        return;
      }
      // First hand-off teaches that kiosk setup is a big-screen job; dismiss the
      // hint the moment they act on it.
      if (!kioskHintSeen) {
        setKioskHintSeen(true);
      }
      hapticSelection();
      // openURL (never canOpenURL — false for https on Android 11+ package
      // visibility); a genuine failure rejects and we toast.
      const opened = await openValidatedUrl(buildGymManageUrl(slugOrUuid), (url) => url.startsWith(WEB_BASE_URL));
      if (!opened) {
        showToast(t('mobile.myGyms.manageError'), 'error');
      }
    },
    [kioskHintSeen, setKioskHintSeen, showToast, t],
  );

  // Stable, void-returning wrapper so the async hand-off doesn't float a promise
  // through the row prop and doesn't defeat MyGymRow's memo with a fresh closure.
  const handleManageKiosks = useCallback(
    (gym: Gym) => {
      void manageKiosks(gym);
    },
    [manageKiosks],
  );

  const openGymFinder = useOpenGymFinder(router);
  const goToWallFinder = useCallback(() => {
    hapticSelection();
    openGymFinder();
  }, [openGymFinder]);

  // Each section pages on its own; the "more" row reads its section's state.
  const { fetchNextPage: fetchMoreRun, isFetchingNextPage: isFetchingRun } = myGymsQuery;
  const { fetchNextPage: fetchMoreFollowed, isFetchingNextPage: isFetchingFollowed } = followedQuery;
  const runPageFailed = myGymsQuery.isFetchNextPageError;
  const followedPageFailed = followedQuery.isFetchNextPageError;
  const pagingState = useMemo(
    () => ({ isFetchingRun, isFetchingFollowed, runPageFailed, followedPageFailed }),
    [isFetchingRun, isFetchingFollowed, runPageFailed, followedPageFailed],
  );
  const loadMore = useCallback(
    (section: YourGymsSection) => {
      void (section === 'run' ? fetchMoreRun() : fetchMoreFollowed());
    },
    [fetchMoreRun, fetchMoreFollowed],
  );
  const retrySection = useCallback(
    (section: YourGymsSection) => {
      void (section === 'run' ? refetch() : refetchFollowed());
    },
    [refetch, refetchFollowed],
  );

  const renderItem = useCallback<ListRenderItem<YourGymsItem>>(
    ({ item }) => {
      if (item.kind === 'header') {
        return (
          <SectionHeader
            title={t(item.section === 'run' ? 'mobile.myGyms.runSection' : 'mobile.myGyms.followedSection')}
          />
        );
      }
      if (item.kind === 'more') {
        const isRun = item.section === 'run';
        return (
          <YourGymsMoreButton
            section={item.section}
            label={t((isRun ? runPageFailed : followedPageFailed) ? 'mobile.myGyms.retry' : 'gymReporting.moreGyms')}
            disabled={isRun ? isFetchingRun : isFetchingFollowed}
            onPress={loadMore}
          />
        );
      }
      if (item.kind === 'error') {
        return (
          <YourGymsMoreButton
            section={item.section}
            label={t('mobile.myGyms.retry')}
            disabled={false}
            onPress={retrySection}
          />
        );
      }
      const { gym } = item;
      return (
        <View style={styles.rowSlot}>
          <MyGymRow
            gym={gym}
            currentUserId={currentUserId}
            roleLabels={roleLabels}
            manageLabel={t('mobile.myGyms.manageKiosks')}
            manageAccessibilityLabel={t('mobile.myGyms.manageKiosksFor', { gym: gym.name })}
            analyticsLabel={t('gymReporting.title')}
            analyticsAccessibilityLabel={t('gymReporting.openForGym', { gym: gym.name })}
            noAddressLabel={t('mobile.myGyms.noAddress')}
            onOpenGym={openGym}
            onOpenAnalytics={openAnalytics}
            onManageKiosks={handleManageKiosks}
          />
        </View>
      );
    },
    [
      currentUserId,
      roleLabels,
      t,
      openGym,
      openAnalytics,
      handleManageKiosks,
      loadMore,
      retrySection,
      isFetchingRun,
      isFetchingFollowed,
      runPageFailed,
      followedPageFailed,
    ],
  );

  if (placardReason) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <OfflineState reason={placardReason} onRetry={retryAll} />
      </View>
    );
  }

  if (isLoading || auth.isLoading || isLoadingViewer) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!hasGyms && (runFailed || followedFailed)) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <Icon name="error" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.myGyms.loadError')}
        </Text>
        <Button title={t('mobile.myGyms.retry')} variant="outlined" onPress={retryAll} style={styles.stateButton} />
      </View>
    );
  }

  if (!hasGyms) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <Icon name="location" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.myGyms.emptyTitle')}
        </Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.stateBody}>
          {t('mobile.myGyms.emptyBody')}
        </Text>
        <Button title={t('mobile.myGyms.findGym')} onPress={goToWallFinder} style={styles.stateButton} />
      </View>
    );
  }

  const showKioskHint =
    !kioskHintSeen && items.some((item) => item.kind === 'gym' && item.section === 'run' && item.gym.canEdit);

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {header}
      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={yourGymsItemKey}
        getItemType={yourGymsItemType}
        extraData={pagingState}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          showKioskHint ? (
            <View style={[styles.hint, { backgroundColor: systemColors.secondaryBackground }]}>
              <Icon name="tv" size={18} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.hintText}>
                {t('mobile.myGyms.kioskHint')}
              </Text>
              <PressableSurface
                onPress={() => setKioskHintSeen(true)}
                feedback="opacity"
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('mobile.myGyms.kioskHintDismiss')}
              >
                <Icon name="close" size={16} color={systemColors.secondaryLabel} />
              </PressableSurface>
            </View>
          ) : null
        }
      />
    </View>
  );
}

/** A section's "Show more gyms" (one page per tap) or its Try again after a failed read. */
const YourGymsMoreButton = memo(function YourGymsMoreButton({
  section,
  label,
  disabled,
  onPress,
}: {
  section: YourGymsSection;
  label: string;
  disabled: boolean;
  onPress: (section: YourGymsSection) => void;
}) {
  const handlePress = useCallback(() => onPress(section), [onPress, section]);
  return (
    <View style={styles.footer}>
      <Button variant="outlined" title={label} disabled={disabled} onPress={handlePress} />
    </View>
  );
});

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateBody: {
    marginTop: spacing[2],
    textAlign: 'center',
  },
  stateButton: {
    marginTop: spacing[4],
  },
  listContent: { padding: spacing[4] },
  rowSlot: { paddingBottom: spacing[3] },
  footer: { paddingBottom: spacing[3] },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginBottom: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    borderRadius: borderRadius.lg,
  },
  hintText: {
    flex: 1,
  },
});
