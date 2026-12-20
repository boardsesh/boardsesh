import { ReadableColumn } from '../../../src/components/ReadableColumn';
import { AccessibleTextInput as TextInput } from '../../../src/components/AccessibleTextInput';
import { useTypographyStyles, type TypographyScale } from '../../../src/hooks/use-typography-styles';
import { PressableSurface } from '../../../src/components/PressableSurface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useUserPlaylists } from '@boardsesh/playlists-react';
import type { Playlist, PlaylistLibrarySource } from '@boardsesh/graphql/operations/playlists';
import { Text } from '../../../src/components/Text';
import { Icon } from '../../../src/components/Icon';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { PlaylistListRow, PlaylistListRowSeparator } from '../../../src/components/playlist';
import { useAuth } from '../../../src/providers/auth-provider';
import { useTheme } from '../../../src/providers/theme-provider';
import { useAuthToken } from '../../../src/lib/graphql/use-auth-token';
import { CapsuleRow } from '../../../src/components/filter-capsules/CapsuleRow';
import type { Capsule } from '../../../src/components/filter-capsules/CapsuleRow.types';
import { LIBRARY_SOURCES, libraryRowMeta, librarySourceFromParam } from '../../../src/lib/playlists/library-source';
import { useBottomChromeMetrics } from '../../../src/hooks/use-bottom-chrome-metrics';
import { useDrainAllPages } from '../../../src/hooks/use-drain-all-pages';
import { sortAndFilterPlaylists } from '../../../src/lib/sort-filter-playlists';
import { spacing } from '../../../src/theme/tokens';
import { usePullRefresh } from '../../../src/hooks/use-pull-refresh';
import { useUserReadRefresh } from '../../../src/hooks/use-user-read-refresh';

/**
 * "My Playlists" — the full, vertical, alphabetical library with a title
 * filter. Chips pick All · Made by you · Saved (#8387); a `source=saved` param
 * (Discover's "N more saved on other boards ›") opens on Saved. The list spans
 * every board, so each row names its board, and a saved playlist names who made
 * it. Auto-generated / smart playlists never appear here — they come from
 * separate queries.
 */
export default function AllPlaylistsScreen() {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('playlists');
  const { systemColors, brandColors } = useTheme();
  const bottomChrome = useBottomChromeMetrics();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: token = null } = useAuthToken();
  const { source: sourceParam } = useLocalSearchParams<{ source?: string | string[] }>();
  const [source, setSource] = useState<PlaylistLibrarySource>(() => librarySourceFromParam(sourceParam));
  // A second push of this screen with another param (the Saved footer while it
  // is already open) moves the chips too.
  const lastSourceParamRef = useRef(sourceParam);
  if (lastSourceParamRef.current !== sourceParam) {
    lastSourceParamRef.current = sourceParam;
    setSource(librarySourceFromParam(sourceParam));
  }

  const effectiveToken = isAuthenticated ? token : null;

  // Every board: saved playlists are the point of "find it on any board", and
  // the rows name their board, so mixing boards reads clearly.
  const { playlists, isLoading, isLoadingMore, hasMore, hasError, hasLoadMoreError, loadMore, retryLoadMore, refetch } =
    useUserPlaylists({
      token: effectiveToken,
      source,
      pageSize: 50,
    });

  const sourceLabels = useMemo<Record<PlaylistLibrarySource, string>>(
    () => ({ ALL: t('save.library.all'), OWNED: t('save.library.owned'), SAVED: t('save.library.saved') }),
    [t],
  );
  const capsules = useMemo<Capsule[]>(
    () =>
      LIBRARY_SOURCES.map((option) => ({
        kind: 'toggle',
        key: option,
        label: sourceLabels[option],
        active: option === source,
        onPress: () => setSource(option),
      })),
    [sourceLabels, source],
  );

  // Drain every page so the alphabetical sort + title filter see the whole
  // library, not just the first page.
  useDrainAllPages({ hasMore, isLoading, isLoadingMore, loadMore });
  const pullRefresh = usePullRefresh(refetch, isLoading);
  const userReadRefresh = useUserReadRefresh('playlists');
  const previousUserReadRefresh = useRef(userReadRefresh);
  useEffect(() => {
    if (previousUserReadRefresh.current === userReadRefresh) {
      return;
    }
    previousUserReadRefresh.current = userReadRefresh;
    refetch();
  }, [userReadRefresh, refetch]);

  // Refresh on return so an edit/delete made on a pushed detail screen lands here
  // (this list uses its own useState store, not the react-query cache the picker
  // reads). Skip the first focus so we don't double-fetch the mount load. Mirrors
  // the Discover hub's focus refetch. useDrainAllPages re-drains after refetch.
  const hasFocusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        return;
      }
      refetch();
    }, [refetch]),
  );

  const [query, setQuery] = useState('');

  const filtered = useMemo(() => sortAndFilterPlaylists(playlists, query), [playlists, query]);

  const goToPlaylist = useCallback((uuid: string) => {
    router.push(`/(tabs)/discover/${uuid}`);
  }, []);

  // No `filtered.length` dependency: the row reports its own uuid to a single
  // stable handler, and the hairline lives in `ItemSeparatorComponent`. So
  // `renderItem` stays referentially stable across page appends and the memoised
  // rows don't re-render while the library drains.
  const renderItem = useCallback(
    ({ item, index }: { item: Playlist; index: number }) => (
      <PlaylistListRow
        uuid={item.uuid}
        name={item.name}
        climbCount={item.climbCount}
        color={item.color}
        icon={item.icon}
        index={index}
        meta={libraryRowMeta(item, t)}
        onPressUuid={goToPlaylist}
      />
    ),
    [goToPlaylist, t],
  );

  // Signed-out (reachable only via deep link — the entry points are gated on auth).
  if (!isAuthenticated && !authLoading) {
    return (
      <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
        <ReadableColumn style={[styles.readableViewport, styles.centered]}>
          <Icon name="person" size={48} color={systemColors.tertiaryLabel} />
          <Text variant="headline" style={styles.stateTitle}>
            {t('library.signInBanner.title')}
          </Text>
          <PressableSurface onPress={() => router.push('/auth/login')} accessibilityRole="button" hitSlop={8}>
            <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.stateCta}>
              {t('library.signInBanner.cta')}
            </Text>
          </PressableSurface>
        </ReadableColumn>
      </View>
    );
  }

  // The first page failed and nothing is on screen — offer a retry rather than
  // falling through to the "no playlists yet" empty state. A retry flips
  // isLoading back on, so the spinner branch below takes over while it's inflight.
  // The chips stay: offline, All and Saved decline (saves do not sync) while
  // Made by you still reads the phone, so this must not be a dead end.
  if (hasError && !isLoading && playlists.length === 0) {
    return (
      <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
        <View style={styles.chipRow}>
          <CapsuleRow capsules={capsules} />
        </View>
        <ReadableColumn style={[styles.readableViewport, styles.centered]}>
          <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
          <Text variant="headline" style={styles.stateTitle}>
            {t('library.errors.loadTitle')}
          </Text>
          <Text variant="subheadline" style={styles.stateSubtitle}>
            {t('library.errors.loadDescription')}
          </Text>
          <PressableSurface
            onPress={refetch}
            accessibilityRole="button"
            accessibilityLabel={t('library.errors.tryAgain')}
            hitSlop={8}
          >
            <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.stateCta}>
              {t('library.errors.tryAgain')}
            </Text>
          </PressableSurface>
        </ReadableColumn>
      </View>
    );
  }

  const showInitialSpinner = isLoading && playlists.length === 0;
  const showDrainingFooter = isLoadingMore;

  const resolveListEmptyComponent = () => {
    if (playlists.length > 0) {
      return t('library.allPlaylists.noResults', {
        query: query.trim(),
      });
    }
    if (source === 'SAVED') {
      return t('save.library.savedEmptyTitle');
    }
    return t('library.empty.title');
  };
  const resolveListFooterComponent = () => {
    if (hasLoadMoreError) {
      return (
        <PressableSurface
          style={styles.footer}
          onPress={retryLoadMore}
          accessibilityRole="button"
          accessibilityLabel={`${t('library.allPlaylists.loadMoreError')} ${t('library.errors.tryAgain')}`}
        >
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footerError}>
            {t('library.allPlaylists.loadMoreError')}
          </Text>
          <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.footerRetry}>
            {t('library.errors.tryAgain')}
          </Text>
        </PressableSurface>
      );
    }
    if (showDrainingFooter) {
      return (
        <View style={styles.footer}>
          <ActivityIndicator size="small" />
        </View>
      );
    }
    return undefined;
  };
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.readableViewport}>
        <View style={styles.searchWrap}>
          <View style={[styles.searchField, { backgroundColor: systemColors.fill }]}>
            <Icon name="search" size={18} color={systemColors.secondaryLabel} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t('library.allPlaylists.searchPlaceholder')}
              placeholderTextColor={systemColors.tertiaryLabel}
              style={[styles.searchInput, { color: systemColors.label }]}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={t('library.allPlaylists.searchPlaceholder')}
            />
            {query.length > 0 ? (
              <PressableSurface
                onPress={() => setQuery('')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('library.allPlaylists.clearSearch')}
              >
                <Icon name="close" size={16} color={systemColors.secondaryLabel} />
              </PressableSurface>
            ) : null}
          </View>
        </View>

        <View style={styles.chipRow}>
          <CapsuleRow capsules={capsules} />
        </View>

        {showInitialSpinner ? (
          <View style={[styles.flex, styles.centered]}>
            <ActivityIndicator size="large" />
          </View>
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.uuid}
            renderItem={renderItem}
            ItemSeparatorComponent={PlaylistListRowSeparator}
            contentContainerStyle={{ paddingBottom: bottomChrome.scrollBottomPadding + spacing[6] }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            // Pull to refresh (HIG Refresh content controls). `refetch` reports
            // progress through `isLoading`, so the spinner holds until it clears.
            refreshControl={
              <RefreshControl
                refreshing={pullRefresh.refreshing}
                onRefresh={pullRefresh.onRefresh}
                tintColor={brandColors.primary}
              />
            }
            ListEmptyComponent={
              <View style={[styles.centered, styles.emptyBlock]}>
                <Icon name="playlist" size={48} color={systemColors.tertiaryLabel} />
                <Text variant="headline" style={styles.stateTitle}>
                  {resolveListEmptyComponent()}
                </Text>
                {playlists.length === 0 ? (
                  <Text variant="subheadline" style={styles.stateSubtitle}>
                    {source === 'SAVED' ? t('save.library.savedEmptyDescription') : t('library.empty.description')}
                  </Text>
                ) : null}
              </View>
            }
            ListFooterComponent={resolveListFooterComponent()}
          />
        )}
      </ReadableColumn>
    </View>
  );
}

// Drops the empty / no-results block below the search bar toward the optical
// centre (spacing[16] + spacing[4] = 80).
const STATE_BLOCK_TOP_INSET = spacing[16] + spacing[4];

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    readableViewport: { flex: 1, minHeight: 0, minWidth: 0 },
    flex: {
      flex: 1,
    },
    centered: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipRow: {
      paddingBottom: spacing[1],
    },
    searchWrap: {
      paddingHorizontal: spacing[4],
      paddingTop: spacing[2],
      paddingBottom: spacing[2],
    },
    searchField: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing[2],
      minHeight: 40,
      borderRadius: 10,
      paddingHorizontal: spacing[3],
    },
    searchInput: {
      flex: 1,
      fontSize: textStyles.body.fontSize,
      paddingVertical: 0,
    },
    emptyBlock: {
      paddingTop: STATE_BLOCK_TOP_INSET,
      paddingHorizontal: spacing[8],
      gap: spacing[2],
    },
    stateTitle: {
      marginTop: spacing[3],
      opacity: 0.6,
      textAlign: 'center',
    },
    stateSubtitle: {
      opacity: 0.4,
      textAlign: 'center',
    },
    stateCta: {
      marginTop: spacing[3],
    },
    footer: {
      paddingVertical: spacing[4],
      alignItems: 'center',
    },
    footerError: {
      textAlign: 'center',
    },
    footerRetry: {
      marginTop: spacing[1],
    },
  });
