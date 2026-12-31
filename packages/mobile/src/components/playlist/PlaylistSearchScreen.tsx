import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import type { FlashListRef } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { usePlaylistSearch } from '@boardsesh/playlists-react';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import { PlaylistSearchView, type PlaylistSearchFooter, type PlaylistSearchListState } from './PlaylistSearchView';
import { SEARCH_QUERY_MIN_LENGTH, useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { useEndReachedWhileFocused } from '../../hooks/use-end-reached-while-focused';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useAvailableCatalogBoards } from '../../hooks/use-board-catalog';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useMyBoards } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useAuth } from '../../providers/auth-provider';
import type { StoredPlaylistSearchRecent } from '../../settings/types';
import {
  browseTileAnalyticsValue,
  buildBrowseTiles,
  communityBrowseParams,
  type BrowseTile,
  type BrowseTileLabels,
} from '../../lib/discover/playlist-browse';
import {
  PLAYLIST_SEARCH_MAX_LENGTH,
  PLAYLIST_SEARCH_PAGE_SIZE,
  availableSearchFilters,
  buildBrowseRows,
  buildRecentRows,
  buildResultRows,
  clearRecentPlaylistSearches,
  forgetPlaylistSearchRecent,
  matchBoardBrand,
  pickTopResult,
  playlistSearchInput,
  rememberPlaylistSearch,
  rememberPlaylistSearchRecent,
  trackPlaylistSearchRefined,
  trackPlaylistSearchSubmitted,
  useRecentPlaylistSearches,
  type BoardBrandMatch,
  type PlaylistSearchResults,
  type PlaylistSearchRow,
  type SearchFilter,
} from '../../lib/discover/playlist-search';

const EMPTY_ROWS: readonly PlaylistSearchRow[] = [];

/**
 * Discover's playlist search (#8387, "Search A"), pushed from the search glyph
 * in the Discover header. Before typing it browses: tiles for the climber's
 * boards, grade bands, Boardsesh's three kinds of mix and short sessions. The
 * focused field shows the recents. A query searches every board twice, once for
 * climbers' playlists and once for Boardsesh's lists, and leads with one top
 * result. The climber's own layout ranks first and gets its own section.
 */
export function PlaylistSearchScreen() {
  const { t } = useTranslation('playlists');
  const bottomChrome = useBottomChromeMetrics();
  const { isAuthenticated } = useAuth();
  const { data: activeBoard } = useActiveBoard();
  const { data: myBoardsConnection } = useMyBoards(undefined, { enabled: isAuthenticated });
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const catalogBoards = useAvailableCatalogBoards();
  const board = activeBoard ?? null;

  const inputRef = useRef<TextInputInstance>(null);
  const listRef = useRef<FlashListRef<PlaylistSearchRow>>(null);
  const [searchText, setSearchText] = useState('');
  const [fieldFocused, setFieldFocused] = useState(false);
  const { trimmedSearchQuery, debouncedSearchQuery, searchIsDebouncing, canUseSearchQuery } =
    useDebouncedSearchQuery(searchText);

  // --- The two searches ---
  const playlistsInput = useMemo(
    () => playlistSearchInput(debouncedSearchQuery, board, 'playlists'),
    [debouncedSearchQuery, board],
  );
  const mixesInput = useMemo(
    () => playlistSearchInput(debouncedSearchQuery, board, 'mixes'),
    [debouncedSearchQuery, board],
  );
  const playlistsSearch = usePlaylistSearch({
    input: playlistsInput,
    pageSize: PLAYLIST_SEARCH_PAGE_SIZE,
    enabled: canUseSearchQuery,
  });
  const mixesSearch = usePlaylistSearch({
    input: mixesInput,
    pageSize: PLAYLIST_SEARCH_PAGE_SIZE,
    enabled: canUseSearchQuery,
  });

  const boardMatch = useMemo(
    () => (canUseSearchQuery ? matchBoardBrand(debouncedSearchQuery, catalogBoards, board) : null),
    [canUseSearchQuery, debouncedSearchQuery, catalogBoards, board],
  );
  const results = useMemo<PlaylistSearchResults>(
    () => ({
      playlists: playlistsSearch.playlists,
      creators: playlistsSearch.creators,
      mixes: mixesSearch.playlists,
      mixCount: mixesSearch.totalCount,
      boardMatch,
    }),
    [playlistsSearch.playlists, playlistsSearch.creators, mixesSearch.playlists, mixesSearch.totalCount, boardMatch],
  );

  // --- The chip: back to All with every new query ---
  const filters = useMemo(() => availableSearchFilters(results), [results]);
  const [pickedFilter, setPickedFilter] = useState<{ query: string; filter: SearchFilter }>({
    query: '',
    filter: 'all',
  });
  const filter: SearchFilter =
    pickedFilter.query === debouncedSearchQuery && filters.includes(pickedFilter.filter) ? pickedFilter.filter : 'all';
  const changeFilter = useCallback(
    (next: SearchFilter) => {
      setPickedFilter({ query: debouncedSearchQuery, filter: next });
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [debouncedSearchQuery],
  );
  const handleChangeFilter = useCallback(
    (next: SearchFilter) => {
      trackPlaylistSearchRefined('chip', next);
      changeFilter(next);
    },
    [changeFilter],
  );
  const openMixes = useCallback(() => changeFilter('mixes'), [changeFilter]);

  // --- One analytics event per query, once both searches have answered ---
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const reportedQueryRef = useRef<string | null>(null);
  const markSubmitted = useCallback((query: string) => {
    const trimmed = query.trim();
    if (trimmed.length > 0) {
      setSubmittedQuery(trimmed);
    }
  }, []);
  const bothSettled = playlistsSearch.isSettled && mixesSearch.isSettled;
  useEffect(() => {
    if (!submittedQuery || !bothSettled || submittedQuery !== debouncedSearchQuery) {
      return;
    }
    const key = submittedQuery.toLocaleLowerCase();
    if (reportedQueryRef.current === key) {
      return;
    }
    reportedQueryRef.current = key;
    trackPlaylistSearchSubmitted({
      query: submittedQuery,
      resultCount: playlistsSearch.totalCount,
      creatorCount: playlistsSearch.creators.length,
      mixCount: mixesSearch.totalCount,
      topResult: pickTopResult(submittedQuery, results).type,
    });
  }, [
    submittedQuery,
    bothSettled,
    debouncedSearchQuery,
    playlistsSearch.totalCount,
    playlistsSearch.creators.length,
    mixesSearch.totalCount,
    results,
  ]);

  // --- The field ---
  const handleChangeText = useCallback((text: string) => setSearchText(text.slice(0, PLAYLIST_SEARCH_MAX_LENGTH)), []);
  const handleSubmitEditing = useCallback(() => {
    rememberPlaylistSearch(searchText);
    markSubmitted(searchText);
  }, [searchText, markSubmitted]);
  const handleFocus = useCallback(() => setFieldFocused(true), []);
  const handleBlur = useCallback(() => setFieldFocused(false), []);

  // --- Opening things ---
  const openPlaylist = useCallback(
    (playlist: DiscoverablePlaylist) => {
      markSubmitted(trimmedSearchQuery);
      rememberPlaylistSearchRecent({
        kind: 'playlist',
        uuid: playlist.uuid,
        name: playlist.name,
        creatorName: playlist.creatorName,
        color: playlist.color ?? null,
        icon: playlist.icon ?? null,
      });
      router.push(`/(tabs)/discover/${playlist.uuid}`);
    },
    [markSubmitted, trimmedSearchQuery],
  );
  const openCreator = useCallback(
    (creator: PlaylistCreator) => {
      markSubmitted(trimmedSearchQuery);
      rememberPlaylistSearchRecent({
        kind: 'climber',
        userId: creator.userId,
        displayName: creator.displayName,
        avatarUrl: creator.avatarUrl ?? null,
      });
      router.push({ pathname: '/users/[userId]', params: { userId: creator.userId } });
    },
    [markSubmitted, trimmedSearchQuery],
  );
  const openBoard = useCallback(
    (match: BoardBrandMatch) => {
      markSubmitted(trimmedSearchQuery);
      router.push({
        pathname: '/(tabs)/discover/community',
        params: communityBrowseParams({ title: match.label, boardType: match.boardType }),
      });
    },
    [markSubmitted, trimmedSearchQuery],
  );
  const pressTile = useCallback((tile: BrowseTile) => {
    trackPlaylistSearchRefined('tile', browseTileAnalyticsValue(tile));
    router.push({ pathname: '/(tabs)/discover/community', params: communityBrowseParams(tile.browse) });
  }, []);
  const pressRecent = useCallback(
    (recent: StoredPlaylistSearchRecent) => {
      switch (recent.kind) {
        case 'query':
          setSearchText(recent.query);
          rememberPlaylistSearch(recent.query);
          markSubmitted(recent.query);
          return;
        case 'playlist':
          rememberPlaylistSearchRecent(recent);
          router.push(`/(tabs)/discover/${recent.uuid}`);
          return;
        case 'climber':
          rememberPlaylistSearchRecent(recent);
          router.push({ pathname: '/users/[userId]', params: { userId: recent.userId } });
      }
    },
    [markSubmitted],
  );

  // --- What the list shows ---
  const recents = useRecentPlaylistSearches();
  const browseLabels = useMemo<BrowseTileLabels>(
    () => ({
      'crowd-favorites': t('library.smart.crowdFavorites.title'),
      'hidden-gems': t('library.smart.hiddenGems.title'),
      fresh: t('library.smart.freshMix.title'),
      shortSessions: t('library.search.shortSessions'),
    }),
    [t],
  );
  const myBoards = myBoardsConnection?.boards;
  const visibleBoards = useMemo(
    () => myBoards?.filter((owned) => isBoardConfigVisible(owned)),
    [myBoards, isBoardConfigVisible],
  );
  const browseRows = useMemo(
    () => buildBrowseRows(buildBrowseTiles({ activeBoard: board, myBoards: visibleBoards, labels: browseLabels })),
    [board, visibleBoards, browseLabels],
  );
  const recentRows = useMemo(() => buildRecentRows(recents), [recents]);
  const resultRows = useMemo(
    () => buildResultRows(filter, debouncedSearchQuery, results, board),
    [filter, debouncedSearchQuery, results, board],
  );

  const typing = trimmedSearchQuery.length >= SEARCH_QUERY_MIN_LENGTH;
  const offline = useOfflineQueryState(playlistsSearch.query);
  const waiting = typing && (searchIsDebouncing || playlistsSearch.isLoading || mixesSearch.isLoading);
  const searchFailed = playlistsSearch.hasError || mixesSearch.hasError;
  const resolveListState = (): PlaylistSearchListState => {
    if (!typing) {
      if (fieldFocused && recentRows.length > 0) {
        return {
          kind: 'recents',
        };
      }
      return {
        kind: 'browse',
      };
    }
    if (!searchIsDebouncing && offline.isBlocked && offline.reason && resultRows.length === 0) {
      return {
        kind: 'offline',
        reason: offline.reason,
      };
    }
    if (waiting) {
      return {
        kind: 'loading',
      };
    }
    if (searchFailed && resultRows.length === 0) {
      return {
        kind: 'error',
      };
    }
    if (resultRows.length === 0) {
      return {
        kind: 'empty',
      };
    }
    return {
      kind: 'results',
    };
  };
  const listState: PlaylistSearchListState = resolveListState();
  const resolveRows = () => {
    if (listState.kind === 'browse') {
      return browseRows;
    }
    if (listState.kind === 'recents') {
      return recentRows;
    }
    if (listState.kind === 'results') {
      return resultRows;
    }
    return EMPTY_ROWS;
  };
  const rows = resolveRows();

  // The chip decides which search pages: Boardsesh mixes page their own list, Climbers never page.
  const resolvePagedSearch = () => {
    if (filter === 'mixes') {
      return mixesSearch;
    }
    if (filter === 'climbers') {
      return null;
    }
    return playlistsSearch;
  };
  const pagedSearch = resolvePagedSearch();
  const showResults = listState.kind === 'results';
  const resolveFooter = (): PlaylistSearchFooter => {
    if (!showResults || !pagedSearch) {
      return null;
    }
    if (pagedSearch.hasLoadMoreError) {
      return 'loadMoreError' as const;
    }
    if (pagedSearch.isLoadingMore) {
      return 'loadingMore' as const;
    }
    return null;
  };
  const footer: PlaylistSearchFooter = resolveFooter();
  const loadMore = pagedSearch?.loadMore;
  const retryLoadMore = pagedSearch?.retryLoadMore;
  const handleEndReached = useEndReachedWhileFocused(() => {
    if (showResults) {
      loadMore?.();
    }
  });
  const handleRetryLoadMore = useCallback(() => retryLoadMore?.(), [retryLoadMore]);
  const refetchPlaylists = playlistsSearch.refetch;
  const refetchMixes = mixesSearch.refetch;
  const retry = useCallback(() => {
    refetchPlaylists();
    refetchMixes();
  }, [refetchPlaylists, refetchMixes]);

  return (
    <PlaylistSearchView
      inputRef={inputRef}
      listRef={listRef}
      searchText={searchText}
      onChangeText={handleChangeText}
      onSubmitEditing={handleSubmitEditing}
      onFocusField={handleFocus}
      onBlurField={handleBlur}
      rows={rows}
      listState={listState}
      footer={footer}
      query={debouncedSearchQuery}
      filters={filters}
      filter={filter}
      onChangeFilter={handleChangeFilter}
      onPressTile={pressTile}
      onPressRecent={pressRecent}
      onRemoveRecent={forgetPlaylistSearchRecent}
      onClearRecents={clearRecentPlaylistSearches}
      onOpenPlaylist={openPlaylist}
      onOpenCreator={openCreator}
      onOpenBoard={openBoard}
      onOpenMixes={openMixes}
      onEndReached={handleEndReached}
      onRetry={retry}
      onRetryLoadMore={handleRetryLoadMore}
      bottomPadding={bottomChrome.scrollBottomPadding}
    />
  );
}
