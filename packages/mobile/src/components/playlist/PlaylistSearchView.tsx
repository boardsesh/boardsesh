import { useCallback, type Ref } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import { FlashList, type ListRenderItemInfo } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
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
import type { OfflineQueryReason } from '../../hooks/use-offline-query-state';
import {
  discoverBrandLabel,
  type DiscoverScopeBoard,
  type DiscoverScopeWidth,
} from '../../lib/discover/discover-scope';
import type { PlaylistSearchRow, PlaylistSearchSection } from '../../lib/discover/playlist-search';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What fills the list when it has no rows, or `results` when it has them. */
export type PlaylistSearchListState =
  | { kind: 'hint' }
  | { kind: 'loading' }
  | { kind: 'offline'; reason: OfflineQueryReason }
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'results' };

/** Under the last row: a failed page's retry, the next page's spinner, or a wider search. */
export type PlaylistSearchFooter = 'loadMoreError' | 'loadingMore' | 'widen' | null;

export type PlaylistSearchViewProps = {
  inputRef?: Ref<TextInputInstance>;
  searchText: string;
  onChangeText: (text: string) => void;
  onSubmitEditing: () => void;
  board: DiscoverScopeBoard | null | undefined;
  width: DiscoverScopeWidth;
  widths: readonly DiscoverScopeWidth[];
  onChangeWidth: (width: DiscoverScopeWidth) => void;
  /** Recent searches before typing; results after. */
  rows: readonly PlaylistSearchRow[];
  listState: PlaylistSearchListState;
  footer: PlaylistSearchFooter;
  /** The query the results are for, quoted in the empty states. */
  query: string;
  /** The next width out, or null at the widest. */
  widenTo: DiscoverScopeWidth | null;
  onWiden: () => void;
  onPressRecent: (query: string) => void;
  onClearRecents: () => void;
  onOpenPlaylist: (uuid: string) => void;
  onOpenCreator: (userId: string) => void;
  onEndReached: () => void;
  onRetry: () => void;
  onRetryLoadMore: () => void;
  /** Room under the last row for the tab bar. */
  bottomPadding: number;
  /** Raise the keyboard on mount. Defaults to true; stories turn it off to show the list. */
  autoFocus?: boolean;
};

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

/** "Search all Kilter boards" / "Search all boards": the one way out of a narrowed search. */
function widenLabel(width: DiscoverScopeWidth, board: DiscoverScopeBoard | null | undefined, t: Translate): string {
  if (width === 'brand' && board) return t('library.search.widenBrand', { brand: discoverBrandLabel(board.boardType) });
  return t('library.search.widenAll');
}

function rowKey(row: PlaylistSearchRow): string {
  return row.key;
}

function rowType(row: PlaylistSearchRow): string {
  return row.kind;
}

/**
 * The playlist search screen as a view: the field, the scope capsule, and one
 * virtualised list of sections. `PlaylistSearchScreen` supplies the data.
 */
export function PlaylistSearchView({
  inputRef,
  searchText,
  onChangeText,
  onSubmitEditing,
  board,
  width,
  widths,
  onChangeWidth,
  rows,
  listState,
  footer,
  query,
  widenTo,
  onWiden,
  onPressRecent,
  onClearRecents,
  onOpenPlaylist,
  onOpenCreator,
  onEndReached,
  onRetry,
  onRetryLoadMore,
  bottomPadding,
  autoFocus = true,
}: PlaylistSearchViewProps) {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const widenText = widenTo ? widenLabel(widenTo, board, t) : null;
  // A narrowed search counts each climber's playlists on the board type (the
  // server never narrows that count to a layout), so the row says which brand.
  // Every spray wall is its own layout, so spray keeps the plain count.
  const creatorCountBrand =
    width !== 'all' && board && board.boardType !== 'spray' ? discoverBrandLabel(board.boardType) : null;

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<PlaylistSearchRow>) => {
      switch (item.kind) {
        case 'recentHeader':
          return (
            <View style={styles.header}>
              <ShelfHeader
                title={t('library.search.recentTitle')}
                // A plain action: Clear empties the list, it opens nothing, so no chevron.
                trailing={
                  <TextAction
                    label={t('library.search.clearRecents')}
                    accessibilityLabel={t('library.search.clearRecentsA11y')}
                    onPress={onClearRecents}
                    reach="up"
                  />
                }
              />
            </View>
          );
        case 'recent':
          return <PlaylistSearchRecentRow query={item.query} onPressQuery={onPressRecent} />;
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
              title={t('library.search.noPlaylistsTitle', { query })}
              actions={widenText ? <TextAction label={widenText} onPress={onWiden} /> : undefined}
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
              onPressUuid={onOpenPlaylist}
            />
          );
        }
        case 'creator':
          return (
            <PlaylistSearchCreatorRow
              creator={item.creator}
              countBrand={creatorCountBrand}
              onPressUserId={onOpenCreator}
            />
          );
      }
    },
    [t, onClearRecents, onPressRecent, query, widenText, onWiden, onOpenPlaylist, onOpenCreator, creatorCountBrand],
  );

  const listEmpty =
    listState.kind === 'hint' ? (
      <EmptyState size="section" icon="search" title={t('library.search.hint')} />
    ) : listState.kind === 'offline' ? (
      <OfflineState reason={listState.reason} onRetry={onRetry} />
    ) : listState.kind === 'loading' ? (
      <View style={styles.loading}>
        <ActivityIndicator size="large" />
      </View>
    ) : listState.kind === 'error' ? (
      <EmptyState
        size="section"
        title={t('library.search.errorTitle')}
        body={t('library.community.errors.loadDescription')}
        actions={<Button title={t('library.errors.tryAgain')} variant="outlined" size="small" onPress={onRetry} />}
      />
    ) : listState.kind === 'empty' ? (
      <EmptyState
        size="section"
        icon="search"
        title={t('library.search.noPlaylistsTitle', { query })}
        body={widenText ? undefined : t('library.search.noPlaylistsBody')}
        actions={widenText ? <Button title={widenText} variant="filled" size="small" onPress={onWiden} /> : undefined}
      />
    ) : null;

  const listFooter =
    footer === 'loadMoreError' ? (
      <View style={styles.footer}>
        <TextAction
          label={t('library.errors.tryAgain')}
          accessibilityLabel={`${t('library.community.loadMoreError')} ${t('library.errors.tryAgain')}`}
          onPress={onRetryLoadMore}
        />
      </View>
    ) : footer === 'loadingMore' ? (
      <View style={styles.footer}>
        <ActivityIndicator size="small" />
      </View>
    ) : footer === 'widen' && widenText ? (
      // The end of a narrowed search: one tap looks wider.
      <View style={styles.footer}>
        <TextAction label={widenText} onPress={onWiden} />
      </View>
    ) : null;

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.readableViewport}>
        <View style={styles.searchRow}>
          <SearchField
            ref={inputRef}
            value={searchText}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmitEditing}
            placeholder={t('library.search.placeholder')}
            clearAccessibilityLabel={t('library.allPlaylists.clearSearch')}
            autoFocus={autoFocus}
          />
        </View>
        <View style={styles.scopeRow}>
          <DiscoverScopeCapsule board={board} width={width} widths={widths} onChange={onChangeWidth} />
        </View>
        <FlashList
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
  scopeRow: { paddingBottom: spacing[2] },
  header: { paddingTop: spacing[4], paddingBottom: spacing[2] },
  loading: { paddingVertical: spacing[8], alignItems: 'center' },
  footer: { paddingVertical: spacing[5], alignItems: 'center' },
});
