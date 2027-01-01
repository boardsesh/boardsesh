import { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from '../../../src/components/Text';
import { Icon } from '../../../src/components/Icon';
import { Button } from '../../../src/components/Button';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { OfflineState } from '../../../src/components/OfflineState';
import { useOpenClimberVideo } from '../../../src/components/climb-videos/use-open-climber-video';
import { useUserVideos, type UserVideoItem } from '../../../src/components/climb-videos/use-user-videos';
import { VideoGridCell } from '../../../src/components/climb-videos/VideoGridCell';
import { usePostingSheet } from '../../../src/components/video-post/use-posting-sheet';
import { useEndReachedWhileFocused } from '../../../src/hooks/use-end-reached-while-focused';
import { usePrivacyCredentialScope } from '../../../src/hooks/use-privacy-scoped-state';
import { useIsBlocked } from '../../../src/lib/user-blocks/use-blocked-users';
import { useOfflineQueryState } from '../../../src/hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../../src/hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../../src/providers/theme-provider';
import { spacing } from '../../../src/theme/tokens';

const GRID_COLUMNS = 3;
const GRID_PAGE_SIZE = 30;

const keyExtractor = ({ key }: UserVideoItem) => key;
// Its own pool for each kind of card, so a recycled cell never swaps one for the other.
const kindOf = ({ kind }: UserVideoItem) => kind;

/**
 * Full vertical grid of a climber's beta videos — the "See all" target of the
 * profile beta shelf. Same offset-paged hook as the shelf, drained one page per
 * end-reach.
 */
export default function UserBetaScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const blocked = useIsBlocked(userId);
  const scope = usePrivacyCredentialScope();
  // The linked videos use a local page store. Retire it immediately on a
  // block, a change of account, or navigation to another profile.
  return <UserBetaGrid key={JSON.stringify([userId, scope, blocked])} userId={userId} blocked={blocked} />;
}

function UserBetaGrid({ userId, blocked }: { userId: string; blocked: boolean | undefined }) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const navigation = useNavigation();
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];

  // This route can open directly, without the profile's access decision.
  // Always reauthorize the grid and the player it opens.
  const restrictedProfile = true;
  const { items, canWatch, isLoading, isLoadingMore, hasError, loadMore, refetch } = useUserVideos(
    blocked === false ? userId : undefined,
    GRID_PAGE_SIZE,
    restrictedProfile,
  );
  const { open: showPosting, sheet } = usePostingSheet();
  const open = useOpenClimberVideo(userId, items, GRID_PAGE_SIZE, showPosting, restrictedProfile);

  // Solid native header with a title + back button (the root stack defaults to
  // headerShown: false), matching the "See all" playlist screen.
  useEffect(() => {
    navigation.setOptions({
      headerShown: true,
      headerTransparent: false,
      headerBlurEffect: undefined,
      title: t('mobile.profile.betaShelf.allTitle'),
    });
  }, [navigation, t]);

  const handleEndReached = useEndReachedWhileFocused(loadMore);

  const renderItem = useCallback(
    ({ item }: { item: UserVideoItem }) => <VideoGridCell item={item} areLinksNamed={canWatch} onOpen={open} />,
    [canWatch, open],
  );

  // `useUserVideos` reads two lists, one of them a hand-rolled offset-paged
  // store and not a React Query result, so hand the reducer the same three facts
  // in its own shape: it only ever reads status / fetchStatus / data.
  const resolveStatus = () => {
    if (hasError) {
      return 'error' as const;
    }
    if (isLoading) {
      return 'pending' as const;
    }
    return 'success' as const;
  };
  const offlineQuery = useOfflineQueryState({
    status: resolveStatus(),
    fetchStatus: isLoading ? 'fetching' : 'idle',
    data: items.length > 0 ? items : undefined,
  });

  if (blocked === undefined || (isLoading && items.length === 0)) {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  // "Couldn't load this" is the wrong story when nothing could have loaded —
  // say whether it is the phone, us, or a switch the climber flipped.
  if (offlineQuery.isBlocked && offlineQuery.reason) {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <OfflineState reason={offlineQuery.reason} onRetry={refetch} />
      </View>
    );
  }

  if (hasError && items.length === 0) {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.profile.errorTitle')}
        </Text>
        <View style={styles.stateCta}>
          <Button title={t('mobile.social.retry')} onPress={refetch} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <FlashList
        data={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        getItemType={kindOf}
        numColumns={GRID_COLUMNS}
        contentContainerStyle={{ paddingTop: spacing[3], paddingBottom, paddingHorizontal: spacing[2] }}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.stateBlock}>
            <Icon name="video" size={48} color={systemColors.tertiaryLabel} />
            <Text variant="headline" style={styles.stateTitle}>
              {t('mobile.profile.betaShelf.empty')}
            </Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.stateBody}>
              {t('mobile.profile.betaShelf.emptyBody')}
            </Text>
          </View>
        }
        ListFooterComponent={
          isLoadingMore ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : null
        }
      />
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
  stateBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: spacing[16],
    paddingHorizontal: spacing[8],
    gap: spacing[2],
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
  footer: {
    paddingVertical: spacing[5],
    alignItems: 'center',
  },
});
