import { useCallback, useMemo, type Ref } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { FlashList, type FlashListRef, type ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { CapsuleRow } from '../filter-capsules/CapsuleRow';
import type { Capsule } from '../filter-capsules/CapsuleRow.types';
import { OfflineState } from '../OfflineState';
import { ReadableColumn } from '../ReadableColumn';
import { SearchField } from '../SearchField';
import { ShelfHeader } from '../ShelfHeader';
import { TextAction } from '../TextAction';
import {
  BrowseTileRow,
  ClimberResultRow,
  ClimberStrip,
  MixResultRow,
  MixesFoldRow,
  PlaylistResultRow,
  RecentRow,
  TopBoardResult,
  TopClimberResult,
  TopPlaylistResult,
  type SearchArtReadiness,
} from './PlaylistSearchRows';
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import type { BrowseTile } from '../../lib/discover/playlist-browse';
import {
  recentKey,
  searchResultBoardLabel,
  type BoardBrandMatch,
  type PlaylistSearchHeader,
  type PlaylistSearchRow,
  type SearchFilter,
} from '../../lib/discover/playlist-search';
import type { StoredPlaylistSearchRecent } from '../../settings/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * What the list shows: the Browse tiles before typing, the recents with the
 * field focused, or a query's state. `rows` carries the tiles, recents and
 * results; the other states draw their own placard.
 */
export type PlaylistSearchListState =
  | { kind: 'browse' }
  | { kind: 'recents' }
  | { kind: 'loading' }
  | { kind: 'offline'; reason: OfflineQueryReason }
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'results' };

/** Under the last row: a failed page's retry, or the next page's spinner. */
export type PlaylistSearchFooter = 'loadMoreError' | 'loadingMore' | null;

export type PlaylistSearchViewProps = {
  inputRef?: Ref<TextInputInstance>;
  /** The screen scrolls back to the top when a chip changes what the list holds. */
  listRef?: Ref<FlashListRef<PlaylistSearchRow>>;
  searchText: string;
  onChangeText: (text: string) => void;
  onSubmitEditing: () => void;
  onFocusField: () => void;
  onBlurField: () => void;
  rows: readonly PlaylistSearchRow[];
  listState: PlaylistSearchListState;
  footer: PlaylistSearchFooter;
  /** The query the results are for, quoted in the empty state. */
  query: string;
  /** The chips with results under them; empty hides the row. */
  filters: readonly SearchFilter[];
  filter: SearchFilter;
  onChangeFilter: (filter: SearchFilter) => void;
  onPressTile: (tile: BrowseTile) => void;
  onPressRecent: (recent: StoredPlaylistSearchRecent) => void;
  onRemoveRecent: (key: string) => void;
  onClearRecents: () => void;
  onOpenPlaylist: (playlist: DiscoverablePlaylist) => void;
  onOpenCreator: (creator: PlaylistCreator) => void;
  onOpenBoard: (match: BoardBrandMatch) => void;
  /** The folded "Boardsesh mixes" row: shows them all, under their boards. */
  onOpenMixes: () => void;
  onEndReached: () => void;
  onRetry: () => void;
  onRetryLoadMore: () => void;
  /** Room under the last row for the tab bar. */
  bottomPadding: number;
  /** Stories only: raise the keyboard on mount. */
  autoFocus?: boolean;
  /** Stories only: each board drawing reports when it has painted. */
  onArtReadiness?: SearchArtReadiness;
};

function headerTitle(header: PlaylistSearchHeader, t: Translate): string {
  switch (header.type) {
    case 'browse':
      return t('library.search.browseTitle');
    case 'recent':
      return t('library.search.recentTitle');
    case 'top':
      return t('library.search.topResultTitle');
    case 'onLayout':
      return t('library.search.onLayoutTitle', { layout: header.layoutLabel });
    case 'playlists':
      return t('library.search.playlistsTitle');
    case 'climbers':
      return t('library.search.climbersTitle');
    case 'otherBoards':
      return t('library.search.otherBoardsTitle');
    case 'board':
      return header.label;
  }
}

function filterLabel(filter: SearchFilter, t: Translate): string {
  switch (filter) {
    case 'all':
      return t('library.search.filterAll');
    case 'playlists':
      return t('library.search.playlistsTitle');
    case 'climbers':
      return t('library.search.climbersTitle');
    case 'mixes':
      return t('library.search.mixesTitle');
  }
}

function rowKey(row: PlaylistSearchRow): string {
  return row.key;
}

function rowType(row: PlaylistSearchRow): string {
  return row.kind;
}

/**
 * Playlist search as a view: the field, the result chips once there are
 * results, and one virtualised list holding the Browse tiles, the recents or
 * the results. `PlaylistSearchScreen` supplies the data.
 */
export function PlaylistSearchView({
  inputRef,
  listRef,
  searchText,
  onChangeText,
  onSubmitEditing,
  onFocusField,
  onBlurField,
  rows,
  listState,
  footer,
  query,
  filters,
  filter,
  onChangeFilter,
  onPressTile,
  onPressRecent,
  onRemoveRecent,
  onClearRecents,
  onOpenPlaylist,
  onOpenCreator,
  onOpenBoard,
  onOpenMixes,
  onEndReached,
  onRetry,
  onRetryLoadMore,
  bottomPadding,
  autoFocus = false,
  onArtReadiness,
}: PlaylistSearchViewProps) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const formatGradeBand = usePlaylistGradeBand();

  const capsules = useMemo<Capsule[]>(
    () =>
      filters.map((option) => ({
        key: option,
        kind: 'toggle',
        label: filterLabel(option, t),
        active: option === filter,
        onPress: () => onChangeFilter(option),
      })),
    [filters, filter, onChangeFilter, t],
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<PlaylistSearchRow>) => {
      switch (item.kind) {
        case 'header':
          return (
            <View style={styles.header}>
              <ShelfHeader
                title={headerTitle(item.header, t)}
                // A plain action: Clear empties the list, it opens nothing, so no chevron.
                trailing={
                  item.header.type === 'recent' ? (
                    <TextAction
                      label={t('library.search.clearRecents')}
                      accessibilityLabel={t('library.search.clearRecentsA11y')}
                      onPress={onClearRecents}
                      reach="up"
                    />
                  ) : undefined
                }
              />
            </View>
          );
        case 'tiles':
          return <BrowseTileRow tiles={item.tiles} onPressTile={onPressTile} onArtReadiness={onArtReadiness} />;
        case 'recent':
          return (
            <RecentRow
              recent={item.recent}
              recentKey={recentKey(item.recent)}
              onPressRecent={onPressRecent}
              onRemoveRecent={onRemoveRecent}
            />
          );
        case 'topBoard':
          return <TopBoardResult match={item.match} onOpenBoard={onOpenBoard} onArtReadiness={onArtReadiness} />;
        case 'topPlaylist':
          return (
            <TopPlaylistResult
              playlist={item.playlist}
              mixKind={item.mixKind}
              boardLabel={searchResultBoardLabel(item.playlist)}
              onOpenPlaylist={onOpenPlaylist}
            />
          );
        case 'topClimber':
          return <TopClimberResult creator={item.creator} onOpenCreator={onOpenCreator} />;
        case 'playlist':
          return (
            <PlaylistResultRow
              playlist={item.playlist}
              boardLabel={item.boardLabel}
              gradeLabel={formatGradeBand(item.playlist.gradeSummary, item.playlist.boardType)}
              index={item.index}
              onOpenPlaylist={onOpenPlaylist}
            />
          );
        case 'climberStrip':
          return <ClimberStrip creators={item.creators} onOpenCreator={onOpenCreator} />;
        case 'climber':
          return <ClimberResultRow creator={item.creator} onOpenCreator={onOpenCreator} />;
        case 'mixesFold':
          return <MixesFoldRow count={item.count} covers={item.covers} onPress={onOpenMixes} />;
        case 'mix':
          return (
            <MixResultRow
              playlist={item.playlist}
              mixKind={item.mixKind}
              detail={item.detail}
              index={item.index}
              onOpenPlaylist={onOpenPlaylist}
            />
          );
      }
    },
    [
      t,
      formatGradeBand,
      onClearRecents,
      onPressTile,
      onArtReadiness,
      onPressRecent,
      onRemoveRecent,
      onOpenBoard,
      onOpenPlaylist,
      onOpenCreator,
      onOpenMixes,
    ],
  );

  const resolveListEmpty = () => {
    if (listState.kind === 'offline') {
      return <OfflineState reason={listState.reason} onRetry={onRetry} />;
    }
    if (listState.kind === 'loading') {
      return (
        <View style={styles.loading}>
          <ActivityIndicator size="large" />
        </View>
      );
    }
    if (listState.kind === 'error') {
      return (
        <EmptyState
          size="section"
          title={t('library.search.errorTitle')}
          body={t('library.community.errors.loadDescription')}
          actions={<Button title={t('library.errors.tryAgain')} variant="outlined" size="small" onPress={onRetry} />}
        />
      );
    }
    if (listState.kind === 'empty') {
      return (
        <EmptyState
          size="section"
          icon="search"
          title={t('library.search.noPlaylistsTitle', {
            query,
          })}
          body={t('library.search.noPlaylistsBody')}
        />
      );
    }
    return null;
  };
  const listEmpty = resolveListEmpty();

  const resolveListFooter = () => {
    if (footer === 'loadMoreError') {
      return (
        <View style={styles.footer}>
          <TextAction
            label={t('library.errors.tryAgain')}
            accessibilityLabel={`${t('library.community.loadMoreError')} ${t('library.errors.tryAgain')}`}
            onPress={onRetryLoadMore}
          />
        </View>
      );
    }
    if (footer === 'loadingMore') {
      return (
        <View style={styles.footer}>
          <ActivityIndicator size="small" />
        </View>
      );
    }
    return null;
  };
  const listFooter = resolveListFooter();

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.readableViewport}>
        <View style={styles.searchRow}>
          <SearchField
            ref={inputRef}
            value={searchText}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmitEditing}
            onFocus={onFocusField}
            onBlur={onBlurField}
            placeholder={t('library.search.placeholder')}
            clearAccessibilityLabel={t('library.allPlaylists.clearSearch')}
            autoFocus={autoFocus}
          />
        </View>
        {/* Chips only once there are results to narrow, and only the kinds that have some. */}
        {listState.kind === 'results' && capsules.length > 0 ? (
          <View style={styles.chips}>
            <CapsuleRow capsules={capsules} />
          </View>
        ) : null}
        <FlashList
          ref={listRef}
          data={rows}
          renderItem={renderItem}
          keyExtractor={rowKey}
          getItemType={rowType}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReached={onEndReached}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingBottom: bottomPadding + spacing[6] }}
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
  chips: { paddingBottom: spacing[1] },
  header: { paddingTop: spacing[4], paddingBottom: spacing[2] },
  loading: { paddingVertical: spacing[8], alignItems: 'center' },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
});
