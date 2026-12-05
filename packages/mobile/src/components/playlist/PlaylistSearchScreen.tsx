import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { usePlaylistSearch } from '@boardsesh/playlists-react';
import { PlaylistSearchView, type PlaylistSearchFooter, type PlaylistSearchListState } from './PlaylistSearchView';
import { SEARCH_QUERY_MIN_LENGTH, useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import {
  availableDiscoverWidths,
  resolveDiscoverScope,
  type DiscoverScopeWidth,
} from '../../lib/discover/discover-scope';
import {
  PLAYLIST_SEARCH_MAX_LENGTH,
  PLAYLIST_SEARCH_PAGE_SIZE,
  buildPlaylistSearchRows,
  buildRecentSearchRows,
  clearRecentPlaylistSearches,
  playlistSearchInput,
  rememberPlaylistSearch,
  trackPlaylistSearchSubmitted,
  useRecentPlaylistSearches,
  widerScopeWidth,
} from '../../lib/discover/playlist-search';

const EMPTY_ROWS: readonly never[] = [];

/**
 * Discover's playlist search (#8387), pushed from the search glyph in the
 * Discover header. One field searches every board's public playlists and the
 * climbers who made them. It starts at "All boards" whatever width Discover
 * shows, with the climber's own layout ranked first; the capsule narrows only
 * this search and the hub keeps its own. Every row names its board.
 */
export function PlaylistSearchScreen() {
  const bottomChrome = useBottomChromeMetrics();
  const { data: activeBoard } = useActiveBoard();

  // Starts at every board: search looks everywhere and ranks the climber's own
  // layout first. A change here is this search's alone, so narrowing a search
  // never quietly narrows Discover.
  const [pickedWidth, setPickedWidth] = useState<DiscoverScopeWidth>('all');
  const scope = resolveDiscoverScope(activeBoard, pickedWidth);
  const widths = availableDiscoverWidths(activeBoard);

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
  const recentRows = useMemo(() => buildRecentSearchRows(recents), [recents]);

  const offline = useOfflineQueryState(search.query);
  const waiting = typing && (searchIsDebouncing || search.isLoading);
  const listState: PlaylistSearchListState = !typing
    ? { kind: 'hint' }
    : !searchIsDebouncing && offline.isBlocked && offline.reason && resultRows.length === 0
      ? { kind: 'offline', reason: offline.reason }
      : waiting
        ? { kind: 'loading' }
        : search.hasError
          ? { kind: 'error' }
          : resultRows.length === 0
            ? { kind: 'empty' }
            : { kind: 'results' };
  const showResults = listState.kind === 'results';
  const footer: PlaylistSearchFooter = !showResults
    ? null
    : search.hasLoadMoreError
      ? 'loadMoreError'
      : search.isLoadingMore
        ? 'loadingMore'
        : !search.hasMore && widerWidth && playlists.length > 0
          ? 'widen'
          : null;

  const handleEndReached = useCallback(() => {
    if (showResults) loadMore();
  }, [showResults, loadMore]);

  return (
    <PlaylistSearchView
      inputRef={inputRef}
      searchText={searchText}
      onChangeText={handleChangeText}
      onSubmitEditing={handleSubmitEditing}
      board={activeBoard}
      width={scopeWidth}
      widths={widths}
      onChangeWidth={setPickedWidth}
      rows={!typing ? recentRows : showResults ? resultRows : EMPTY_ROWS}
      listState={listState}
      footer={footer}
      query={debouncedSearchQuery}
      widenTo={widerWidth}
      onWiden={widen}
      onPressRecent={handleRecentPress}
      onClearRecents={clearRecentPlaylistSearches}
      onOpenPlaylist={openPlaylist}
      onOpenCreator={openCreator}
      onEndReached={handleEndReached}
      onRetry={refetch}
      onRetryLoadMore={retryLoadMore}
      bottomPadding={bottomChrome.scrollBottomPadding}
    />
  );
}
