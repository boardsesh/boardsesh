import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { usePlaylistSearch } from '@boardsesh/playlists-react';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';
import { ReadableColumn } from '../ReadableColumn';
import { SearchField } from '../SearchField';
import { ShelfHeader } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import { PlaylistListRow } from './PlaylistListRow';
import { PlaylistSearchCreatorRow, PlaylistSearchRecentRow } from './PlaylistSearchRows';
import { DiscoverScopeCapsule } from './DiscoverScopeCapsule';
import { SEARCH_QUERY_MIN_LENGTH, useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import {
  discoverBrandLabel,
  resolveDiscoverScope,
  useDiscoverScope,
  type DiscoverScopeBoard,
  type DiscoverScopeWidth,
} from '../../lib/discover/discover-scope';
import {
  PLAYLIST_SEARCH_MAX_LENGTH,
  PLAYLIST_SEARCH_PAGE_SIZE,
  buildPlaylistSearchRows,
  clearRecentPlaylistSearches,
  playlistSearchInput,
  rememberPlaylistSearch,
  trackPlaylistSearchSubmitted,
  useRecentPlaylistSearches,
  widerScopeWidth,
  type PlaylistSearchRow,
  type PlaylistSearchSection,
} from '../../lib/discover/playlist-search';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Before typing: the recent searches, under their own header. */
type RecentRow = { kind: 'recentHeader'; key: string } | { kind: 'recent'; key: string; query: string };
type SearchListRow = PlaylistSearchRow | RecentRow;

function sectionTitle(section: PlaylistSearchSection, t: Translate): string {
  switch (section) {
    case 'playlists':
      return t('library.search.playlistsTitle');
    case 'climbers':
      return t('library.search.climbersTitle');
    case 'morePlaylists':
      return t('library.search.morePlaylistsTitle');
  }
}

function rowKey(row: SearchListRow): string {
  return row.key;
}

function rowType(row: SearchListRow): string {
  return row.kind;
}

/** "Search all Kilter boards" / "Search all boards": the one way out of a narrowed search. */
function widenLabel(width: DiscoverScopeWidth, board: DiscoverScopeBoard | null | undefined, t: Translate): string {
  if (width === 'brand' && board) return t('library.search.widenBrand', { brand: discoverBrandLabel(board.boardType) });
  return t('library.search.widenAll');
}

/**
 * Discover's playlist search (#8387), pushed from the search glyph in the
 * Discover header. One field searches every board's public playlists and the
 * climbers who made them. The capsule starts at the width Discover shows and
 * narrows or widens only this search; the hub keeps its own. Every row names its
 * board, and the server ranks the climber's own layout first.
 */
export function PlaylistSearchScreen() {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const bottomChrome = useBottomChromeMetrics();
  const { data: activeBoard } = useActiveBoard();

  // Starts at the hub's width. A change here is this search's alone: narrowing
  // a search should not quietly narrow Discover.
  const hub = useDiscoverScope(activeBoard);
  const [pickedWidth, setPickedWidth] = useState<DiscoverScopeWidth | null>(null);
  const scope = resolveDiscoverScope(activeBoard, pickedWidth ?? hub.scope.width);
  const widths = hub.widths;

  const inputRef = useRef<TextInputInstance>(null);
  const [searchText, setSearchText] = useState('');
  const { trimmedSearchQuery, debouncedSearchQuery, searchIsDebouncing, canUseSearchQuery } =
    useDebouncedSearchQuery(searchText);

  // Focus once the push has finished; autoFocus alone races the transition.
  useFocusEffect(
    useCallback(() => {
      const handle = setTimeout(() => inputRef.current?.focus(), 350);
      return () => clearTimeout(handle);
    }, []),
  );

  const { width: scopeWidth, boardType: scopeBoardType, layoutId: scopeLayoutId } = scope;
  const input = useMemo(
    () =>
      playlistSearchInput(
        debouncedSearchQuery,
        { width: scopeWidth, boardType: scopeBoardType, layoutId: scopeLayoutId },
        activeBoard,
      ),
    [debouncedSearchQuery, scopeWidth, scopeBoardType, scopeLayoutId, activeBoard],
  );
  const search = usePlaylistSearch({ input, pageSize: PLAYLIST_SEARCH_PAGE_SIZE, enabled: canUseSearchQuery });
  const { playlists, creators, totalCount, isSettled, loadMore, retryLoadMore, refetch } = search;

  // --- Submitting: recents and the one analytics event per query and width ---
  const [submitted, setSubmitted] = useState<{ query: string; width: DiscoverScopeWidth } | null>(null);
  const reportedKeyRef = useRef<string | null>(null);
  const submit = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (trimmed.length === 0) return;
      rememberPlaylistSearch(trimmed);
      setSubmitted({ query: trimmed, width: scopeWidth });
    },
    [scopeWidth],
  );
  useEffect(() => {
    if (!submitted || !isSettled) return;
    if (submitted.query !== debouncedSearchQuery || submitted.width !== scopeWidth) return;
    const key = `${submitted.width}|${submitted.query.toLocaleLowerCase()}`;
    if (reportedKeyRef.current === key) return;
    reportedKeyRef.current = key;
    trackPlaylistSearchSubmitted({
      query: submitted.query,
      width: submitted.width,
      resultCount: totalCount,
      creatorCount: creators.length,
    });
  }, [submitted, isSettled, debouncedSearchQuery, scopeWidth, totalCount, creators.length]);

  const handleChangeText = useCallback((text: string) => setSearchText(text.slice(0, PLAYLIST_SEARCH_MAX_LENGTH)), []);
  const handleSubmitEditing = useCallback(() => submit(searchText), [submit, searchText]);
  const handleRecentPress = useCallback(
    (query: string) => {
      setSearchText(query);
      submit(query);
    },
    [submit],
  );

  const openPlaylist = useCallback(
    (uuid: string) => {
      submit(trimmedSearchQuery);
      router.push(`/(tabs)/discover/${uuid}`);
    },
    [submit, trimmedSearchQuery],
  );
  const openCreator = useCallback(
    (userId: string) => {
      submit(trimmedSearchQuery);
      router.push({ pathname: '/users/[userId]', params: { userId } });
    },
    [submit, trimmedSearchQuery],
  );

  const widerWidth = widerScopeWidth(scopeWidth, widths);
  const widen = useCallback(() => {
    if (widerWidth) setPickedWidth(widerWidth);
  }, [widerWidth]);

  // --- What the list shows ---
  const recents = useRecentPlaylistSearches();
  const typing = trimmedSearchQuery.length >= SEARCH_QUERY_MIN_LENGTH;
  const resultRows = useMemo(() => buildPlaylistSearchRows(playlists, creators), [playlists, creators]);
  const recentRows = useMemo<RecentRow[]>(
    () =>
      recents.length > 0
        ? [
            { kind: 'recentHeader', key: 'recentHeader' },
            ...recents.map((query): RecentRow => ({ kind: 'recent', key: `recent:${query}`, query })),
          ]
        : [],
    [recents],
  );

  const offline = useOfflineQueryState(search.query);
  const waiting = typing && (searchIsDebouncing || search.isLoading);
  const showOffline = typing && !searchIsDebouncing && offline.isBlocked && resultRows.length === 0;
  const showError = typing && !waiting && !showOffline && search.hasError;
  const showResults = typing && !waiting && !showOffline && !showError;
  const data: readonly SearchListRow[] = !typing ? recentRows : showResults ? resultRows : [];

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<SearchListRow>) => {
      switch (item.kind) {
        case 'recentHeader':
          return (
            <View style={styles.header}>
              <ShelfHeader
                title={t('library.search.recentTitle')}
                action={{
                  label: t('library.search.clearRecents'),
                  accessibilityLabel: t('library.search.clearRecentsA11y'),
                  onPress: clearRecentPlaylistSearches,
                }}
              />
            </View>
          );
        case 'recent':
          return <PlaylistSearchRecentRow query={item.query} onPressQuery={handleRecentPress} />;
        case 'header':
          return (
            <View style={styles.header}>
              <ShelfHeader title={sectionTitle(item.section, t)} />
            </View>
          );
        case 'noPlaylists':
          return (
            <EmptyState
              size="quiet"
              title={t('library.search.noPlaylistsTitle', { query: debouncedSearchQuery })}
              actions={
                widerWidth ? <TextAction label={widenLabel(widerWidth, activeBoard, t)} onPress={widen} /> : undefined
              }
            />
          );
        case 'playlist': {
          const { playlist } = item;
          return (
            <PlaylistListRow
              uuid={playlist.uuid}
              name={playlist.name}
              climbCount={playlist.climbCount}
              color={playlist.color}
              icon={playlist.icon}
              index={item.index}
              boardLabel={item.boardLabel}
              meta={t('library.communityByline', {
                creatorName: playlist.creatorName,
                climbCount: t('detail.climbCount', { count: playlist.climbCount ?? 0 }),
              })}
              onPressUuid={openPlaylist}
            />
          );
        }
        case 'creator':
          return <PlaylistSearchCreatorRow creator={item.creator} onPressUserId={openCreator} />;
      }
    },
    [t, handleRecentPress, debouncedSearchQuery, widerWidth, activeBoard, widen, openPlaylist, openCreator],
  );

  const handleEndReached = useCallback(() => {
    if (showResults) loadMore();
  }, [showResults, loadMore]);

  const listEmpty = !typing ? (
    <EmptyState size="section" icon="search" title={t('library.search.hint')} />
  ) : showOffline && offline.reason ? (
    <OfflineState reason={offline.reason} onRetry={refetch} />
  ) : waiting ? (
    <View style={styles.loading}>
      <ActivityIndicator size="large" />
    </View>
  ) : showError ? (
    <EmptyState
      size="section"
      title={t('library.search.errorTitle')}
      body={t('library.community.errors.loadDescription')}
      actions={<Button title={t('library.errors.tryAgain')} variant="outlined" size="small" onPress={refetch} />}
    />
  ) : (
    <EmptyState
      size="section"
      icon="search"
      title={t('library.search.noPlaylistsTitle', { query: debouncedSearchQuery })}
      body={widerWidth ? undefined : t('library.search.noPlaylistsBody')}
      actions={
        widerWidth ? (
          <Button title={widenLabel(widerWidth, activeBoard, t)} variant="filled" size="small" onPress={widen} />
        ) : undefined
      }
    />
  );

  const listFooter = !showResults ? null : search.hasLoadMoreError ? (
    <View style={styles.footer}>
      <TextAction
        label={t('library.errors.tryAgain')}
        accessibilityLabel={`${t('library.community.loadMoreError')} ${t('library.errors.tryAgain')}`}
        onPress={retryLoadMore}
      />
    </View>
  ) : search.isLoadingMore ? (
    <View style={styles.footer}>
      <ActivityIndicator size="small" />
    </View>
  ) : !search.hasMore && widerWidth && playlists.length > 0 ? (
    // The end of a narrowed search: one tap looks wider.
    <View style={styles.footer}>
      <TextAction label={widenLabel(widerWidth, activeBoard, t)} onPress={widen} />
    </View>
  ) : null;

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.readableViewport}>
        <View style={styles.searchRow}>
          <SearchField
            ref={inputRef}
            value={searchText}
            onChangeText={handleChangeText}
            onSubmitEditing={handleSubmitEditing}
            placeholder={t('library.search.placeholder')}
            clearAccessibilityLabel={t('library.allPlaylists.clearSearch')}
            autoFocus
          />
        </View>
        <View style={styles.scopeRow}>
          <DiscoverScopeCapsule board={activeBoard} width={scopeWidth} widths={widths} onChange={setPickedWidth} />
        </View>
        <FlashList
          data={data}
          renderItem={renderItem}
          keyExtractor={rowKey}
          getItemType={rowType}
          extraData={debouncedSearchQuery}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingBottom: bottomChrome.scrollBottomPadding + spacing[6] }}
          ListEmptyComponent={listEmpty}
          ListFooterComponent={listFooter}
        />
      </ReadableColumn>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  readableViewport: { flex: 1, minHeight: 0, minWidth: 0 },
  searchRow: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[2],
  },
  scopeRow: { paddingBottom: spacing[2] },
  header: { paddingTop: spacing[4], paddingBottom: spacing[2] },
  loading: { paddingVertical: spacing[8], alignItems: 'center' },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
});
