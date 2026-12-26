import { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { playlistBoardLabel } from '@boardsesh/board-config';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { Text } from '../../../src/components/Text';
import { Icon } from '../../../src/components/Icon';
import { Button } from '../../../src/components/Button';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { OfflineState } from '../../../src/components/OfflineState';
import { PlaylistListRow, PlaylistListRowSeparator } from '../../../src/components/playlist';
import { useUserPublicPlaylists } from '../../../src/lib/playlists/use-user-public-playlists';
import { useEndReachedWhileFocused } from '../../../src/hooks/use-end-reached-while-focused';
import { useOfflineQueryState } from '../../../src/hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../../src/hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../../src/providers/theme-provider';
import { spacing } from '../../../src/theme/tokens';

const PAGE_SIZE = 30;

const keyExtractor = (playlist: DiscoverablePlaylist) => playlist.uuid;

function openPlaylist(uuid: string) {
  router.push({ pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: uuid } });
}

/**
 * Every public playlist a climber made, from every board: the "See all" target
 * of the profile Playlists shelf (#8387). Each row names its board. One page
 * per end-reach.
 */
export default function UserPlaylistsScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const navigation = useNavigation();
  const bottomChrome = useBottomChromeMetrics();
  const paddingBottom = bottomChrome.scrollBottomPadding + spacing[4];

  const { query, playlists } = useUserPublicPlaylists(userId, { pageSize: PAGE_SIZE });
  const { hasNextPage, isFetchingNextPage, fetchNextPage, refetch } = query;

  // Solid native header with a title + back button, like the beta grid.
  useEffect(() => {
    navigation.setOptions({
      headerShown: true,
      headerTransparent: false,
      headerBlurEffect: undefined,
      title: t('save.profile.title'),
    });
  }, [navigation, t]);

  const loadMore = useEndReachedWhileFocused(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  });
  const retry = useCallback(() => void refetch(), [refetch]);

  const renderItem = useCallback(
    ({ item, index }: { item: DiscoverablePlaylist; index: number }) => (
      <PlaylistListRow
        uuid={item.uuid}
        name={item.name}
        climbCount={item.climbCount}
        color={item.color}
        icon={item.icon}
        index={index}
        meta={t('save.cardMeta', {
          board: playlistBoardLabel(item),
          climbs: t('detail.climbCount', { count: item.climbCount }),
        })}
        onPressUuid={openPlaylist}
      />
    ),
    [t],
  );

  const offlineQuery = useOfflineQueryState(query);

  if (offlineQuery.isBlocked && offlineQuery.reason && offlineQuery.reason !== 'error') {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <OfflineState reason={offlineQuery.reason} onRetry={retry} />
      </View>
    );
  }

  if (query.isPending) {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (query.isError && playlists.length === 0) {
    return (
      <View style={[styles.flex, styles.centered, { backgroundColor: systemColors.background }]}>
        <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('save.profile.loadFailed')}
        </Text>
        <View style={styles.stateCta}>
          <Button title={t('library.errors.tryAgain')} onPress={retry} />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <FlashList
        data={playlists}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ItemSeparatorComponent={PlaylistListRowSeparator}
        contentContainerStyle={{ paddingTop: spacing[2], paddingBottom }}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.stateBlock}>
            <Icon name="playlist" size={48} color={systemColors.tertiaryLabel} />
            <Text variant="headline" style={styles.stateTitle}>
              {t('save.profile.empty')}
            </Text>
          </View>
        }
        ListFooterComponent={
          isFetchingNextPage ? (
            <View style={styles.footer}>
              <ActivityIndicator size="small" />
            </View>
          ) : null
        }
      />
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
  stateCta: {
    marginTop: spacing[4],
  },
  footer: {
    paddingVertical: spacing[5],
    alignItems: 'center',
  },
});
