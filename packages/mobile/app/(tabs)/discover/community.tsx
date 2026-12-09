import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  buildCommunityPlaylistsInput,
  clearCommunityPlaylistFilters,
  effectiveCommunityCreatorScope,
  hasActiveCommunityPlaylistFilters,
  useCommunityPlaylists,
  COMMUNITY_PLAYLIST_SIZE_BANDS,
  DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
  type CommunityPlaylistCreatorScope,
  type CommunityPlaylistFilters,
  type CommunityPlaylistSize,
  type CommunityPlaylistSort,
} from '@boardsesh/playlists-react';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import type { GradeBound } from '@boardsesh/climb-filters';
import { formatGradeBand } from '@boardsesh/play-view';
import { ReadableColumn } from '../../../src/components/ReadableColumn';
import { PressableSurface } from '../../../src/components/PressableSurface';
import { SearchField } from '../../../src/components/SearchField';
import { SegmentedControl } from '../../../src/components/SegmentedControl';
import type { SegmentOption } from '../../../src/components/SegmentedControl.types';
import { Text } from '../../../src/components/Text';
import { Icon } from '../../../src/components/Icon';
import { ActivityIndicator } from '../../../src/components/ActivityIndicator';
import { PlaylistListRow, PlaylistListRowSeparator } from '../../../src/components/playlist';
import { DiscoverScopeCapsule } from '../../../src/components/playlist/DiscoverScopeCapsule';
import { offScopeBoardLabel, useDiscoverScope } from '../../../src/lib/discover/discover-scope';
import {
  applyCommunityBrowse,
  parseCommunityBrowse,
  type CommunityBrowse,
  type CommunityBrowseParams,
} from '../../../src/lib/discover/playlist-browse';
import { GradeRangeRail } from '../../../src/components/grade';
import { useAuth } from '../../../src/providers/auth-provider';
import { useTheme } from '../../../src/providers/theme-provider';
import { useGrades, useProfile } from '../../../src/lib/graphql/hooks';
import { useActiveBoard } from '../../../src/lib/graphql/use-active-board';
import { useBottomChromeMetrics } from '../../../src/hooks/use-bottom-chrome-metrics';
import { usePullRefresh } from '../../../src/hooks/use-pull-refresh';
import { useGradeFormat } from '../../../src/hooks/use-grade-format';
import { usePlaylistGradeBand } from '../../../src/hooks/use-playlist-grade-band';
import { spacing } from '../../../src/theme/tokens';

const SEARCH_DEBOUNCE_MS = 300;
const PAGE_SIZE = 20;

function playlistKey(playlist: DiscoverablePlaylist): string {
  return playlist.uuid;
}

type CommunityParams = CommunityBrowseParams & {
  /** The shelf "See all" came from: 'popular' or 'recent'. */
  sort?: string;
  /** 'following' from the "From climbers you follow" shelf. */
  creator?: string;
};

/**
 * The filters a "See all" opens on: the shelf's own sort, and Following from
 * that shelf. A search Browse tile's grade band opens already picked.
 */
export function initialCommunityFilters(
  params: CommunityParams,
  browse: CommunityBrowse | null = null,
): CommunityPlaylistFilters {
  return {
    ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
    ...(params.sort === 'popular' || params.sort === 'recent' ? { sort: params.sort } : {}),
    ...(params.creator === 'following' ? { creator: 'following' as const } : {}),
    ...(browse?.minGrade !== undefined ? { minGrade: browse.minGrade } : {}),
    ...(browse?.maxGrade !== undefined ? { maxGrade: browse.maxGrade } : {}),
  };
}

/**
 * The full Community Playlists list behind the Discover shelf's "See all":
 * one vertical, paginated list of public playlists on the active board, with a
 * title search, who made it (everyone, mine, or climbers I follow), sort, a
 * climb-count band and a grade range. Every filter lives
 * in one `CommunityPlaylistFilters` object; `buildCommunityPlaylistsInput`
 * turns it into server input, so adding a filter never touches the list.
 */
export default function CommunityPlaylistsScreen() {
  const { t } = useTranslation('playlists');
  const { systemColors, brandColors } = useTheme();
  const bottomChrome = useBottomChromeMetrics();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const {
    data: profile,
    isLoading: profileLoading,
    isFetching: profileFetching,
    refetch: refetchProfile,
  } = useProfile({ enabled: isAuthenticated });
  const { data: activeBoard, isLoading: activeBoardLoading } = useActiveBoard();
  const params = useLocalSearchParams<CommunityParams>();
  // A playlist search Browse tile (#8387) opens this list on one board, grade
  // band, kind of Boardsesh mix or size, under the tile's own title. Read once:
  // the list then belongs to the climber's own filters.
  const [browse] = useState(() => parseCommunityBrowse(params));
  // A tile's board is fixed: no capsule, and Discover's remembered width is left alone.
  const fixedBoardType = browse?.boardType;
  const fixedLayoutId = fixedBoardType ? browse?.layoutId : undefined;
  // The same width as the Discover hub, remembered per board: widening here
  // widens there too. It never changes the active board.
  const { scope, widths, setWidth } = useDiscoverScope(activeBoard);
  const scopeWidth = scope.width;
  const scopeBoardType = fixedBoardType ?? scope.boardType;
  const scopeLayoutId = fixedBoardType ? fixedLayoutId : scope.layoutId;
  // Grades are read on one board type's scale, so "All boards" has no grade filter.
  const boardType = scopeBoardType ?? '';
  const { data: grades } = useGrades(boardType);
  const { gradeFormat } = useGradeFormat();
  const formatPlaylistGradeBand = usePlaylistGradeBand();

  const viewerId = isAuthenticated ? (profile?.id ?? null) : null;

  const [pickedFilters, setFilters] = useState<CommunityPlaylistFilters>(() => initialCommunityFilters(params, browse));
  // The field echoes every keystroke; `filters.search` follows after a pause so
  // typing a word costs one request, not one per letter.
  const [searchInput, setSearchInput] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    },
    [],
  );
  const handleSearchChange = useCallback((text: string) => {
    setSearchInput(text);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      setFilters((previous) => (previous.search === text ? previous : { ...previous, search: text }));
    }, SEARCH_DEBOUNCE_MS);
  }, []);

  const setCreator = useCallback(
    (creator: CommunityPlaylistCreatorScope) => setFilters((previous) => ({ ...previous, creator })),
    [],
  );
  const setSort = useCallback((sort: CommunityPlaylistSort) => setFilters((previous) => ({ ...previous, sort })), []);
  const setSize = useCallback((size: CommunityPlaylistSize) => setFilters((previous) => ({ ...previous, size })), []);
  // The grade rail opens inline under its chip and stays open while the
  // climber adjusts it; every change applies at once, like the other controls.
  const [gradeRailOpen, setGradeRailOpen] = useState(false);
  const toggleGradeRail = useCallback(() => setGradeRailOpen((open) => !open), []);
  // Grade ids are read on the board they were picked on (MoonBoard's 16 is V2,
  // everyone else's V3), so a band only applies while that board is active.
  const [gradeBoardType, setGradeBoardType] = useState<string | null>(() =>
    browse?.minGrade !== undefined || browse?.maxGrade !== undefined ? (fixedBoardType ?? null) : null,
  );
  const setGradeBound = useCallback(
    (bound: GradeBound) => {
      setGradeBoardType(boardType);
      setFilters((previous) => ({
        ...previous,
        minGrade: bound.minGradeId ?? null,
        maxGrade: bound.maxGradeId ?? null,
      }));
    },
    [boardType],
  );
  // After a board switch the old band neither shows nor filters; picking a new
  // one on this board replaces it.
  const filters = useMemo<CommunityPlaylistFilters>(
    () => (gradeBoardType === boardType ? pickedFilters : { ...pickedFilters, minGrade: null, maxGrade: null }),
    [pickedFilters, gradeBoardType, boardType],
  );
  const clearFilters = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    setSearchInput('');
    setFilters((previous) => clearCommunityPlaylistFilters(previous));
  }, []);

  const input = useMemo(
    () =>
      applyCommunityBrowse(
        buildCommunityPlaylistsInput(filters, { viewerId, boardType: scopeBoardType, layoutId: scopeLayoutId }),
        browse,
      ),
    [filters, viewerId, scopeBoardType, scopeLayoutId, browse],
  );

  // Hold the first request until the board and the viewer are known, so the
  // list doesn't fetch unscoped (or with the viewer's own playlists) and then
  // throw that page away. A signed-in viewer whose profile failed to load is
  // not "nobody": Everyone would show their own playlists, so that is an error.
  const viewerKnown = !isAuthenticated || profile != null;
  // `isFetching`, not just `isLoading`: a retry of a failed query keeps
  // `isLoading` false, and the spinner should show while it runs.
  const profileFailed = isAuthenticated && !authLoading && !profileLoading && !profileFetching && profile == null;
  const ready = !authLoading && !activeBoardLoading && viewerKnown;
  const {
    playlists,
    totalCount,
    isLoading,
    isLoadingMore,
    hasMore,
    hasError,
    hasLoadMoreError,
    loadMore,
    retryLoadMore,
    refetch,
  } = useCommunityPlaylists({ input, pageSize: PAGE_SIZE, enabled: ready });
  // With no profile the list hook is idle, so a pull retries the profile.
  // Returns the profile promise so the pull spinner waits for it; the list's
  // own refetch flips `isLoading` synchronously, which the spinner already reads.
  const refreshScreen = useCallback(() => {
    if (profileFailed) {
      return refetchProfile();
    }
    refetch();
    return undefined;
  }, [profileFailed, refetch, refetchProfile]);
  const pullRefresh = usePullRefresh(refreshScreen, isLoading || profileFetching);

  const creatorScope = effectiveCommunityCreatorScope(filters, { viewerId });
  const filtersActive = hasActiveCommunityPlaylistFilters({ ...filters, creator: creatorScope });
  // Following with nothing else narrowing it gets its own empty state: the
  // answer is "your crew hasn't shared any", not "loosen a filter".
  const followingOnly =
    creatorScope === 'following' && !hasActiveCommunityPlaylistFilters({ ...filters, creator: 'everyone' });

  const gradeBound = useMemo<GradeBound>(
    () => ({ minGradeId: filters.minGrade ?? undefined, maxGradeId: filters.maxGrade ?? undefined }),
    [filters.minGrade, filters.maxGrade],
  );
  const gradeBandLabel =
    filters.minGrade !== null || filters.maxGrade !== null
      ? formatGradeBand(
          filters.minGrade ?? filters.maxGrade,
          filters.maxGrade ?? filters.minGrade,
          gradeFormat,
          boardType,
        )
      : null;

  const creatorOptions = useMemo<SegmentOption<CommunityPlaylistCreatorScope>[]>(
    () => [
      { key: 'everyone', label: t('library.community.madeBy.everyone') },
      { key: 'mine', label: t('library.community.madeBy.mine') },
      { key: 'following', label: t('library.community.madeBy.following') },
    ],
    [t],
  );
  const sortOptions = useMemo<SegmentOption<CommunityPlaylistSort>[]>(
    () => [
      { key: 'popular', label: t('library.community.sort.popular') },
      { key: 'recent', label: t('library.community.sort.recent') },
    ],
    [t],
  );
  const sizeOptions = useMemo<SegmentOption<CommunityPlaylistSize>[]>(
    () => [
      { key: 'any', label: t('library.community.size.any') },
      { key: 'short', label: t('library.community.size.short') },
      { key: 'session', label: t('library.community.size.session') },
      { key: 'big', label: t('library.community.size.big') },
    ],
    [t],
  );

  const goToPlaylist = useCallback((uuid: string) => {
    router.push(`/(tabs)/discover/${uuid}`);
  }, []);

  // A widened scope names each other board under the playlist's title. A
  // tile's whole brand is wide too; a tile's one layout is not.
  const widened = fixedBoardType ? fixedLayoutId === undefined : scopeWidth !== 'layout';
  // `t` changes only with the locale, the band formatter only with the grade format.
  const renderItem = useCallback(
    ({ item, index }: { item: DiscoverablePlaylist; index: number }) => (
      <PlaylistListRow
        uuid={item.uuid}
        name={item.name}
        climbCount={item.climbCount}
        color={item.color}
        icon={item.icon}
        index={index}
        meta={t('library.communityByline', {
          creatorName: item.creatorName,
          climbCount: t('detail.climbCount', { count: item.climbCount }),
        })}
        gradeLabel={formatPlaylistGradeBand(item.gradeSummary, item.boardType)}
        boardLabel={widened ? offScopeBoardLabel(item, activeBoard) : null}
        onPressUuid={goToPlaylist}
      />
    ),
    [activeBoard, formatPlaylistGradeBand, goToPlaylist, t, widened],
  );
  // Everything a row reads beyond its item, so FlashList redraws the rows when
  // any of it changes (the active board names other boards under the title).
  const rowInvalidation = useMemo(
    () => ({ activeBoard, formatPlaylistGradeBand, t, widened }),
    [activeBoard, formatPlaylistGradeBand, t, widened],
  );

  // One page per end-reach. The hook ignores a call while a page is in flight
  // or once the list is exhausted.
  const handleEndReached = useCallback(() => {
    if (hasMore) {
      loadMore();
    }
  }, [hasMore, loadMore]);

  // Until the board and viewer are known the hook is idle, which is still a load
  // from the climber's side, not an empty community.
  const showInitialLoad = (isLoading || (!ready && !profileFailed)) && playlists.length === 0;
  const showFirstPageError = (hasError || profileFailed) && !showInitialLoad && playlists.length === 0;
  // A failed pull-to-refresh keeps the rows; the footer offers the retry.
  const showRefreshError = hasError && !isLoading && playlists.length > 0;

  // The count only appears beside rows; the empty states already say "none".
  const summaryParts: string[] = [];
  if (playlists.length > 0) {
    summaryParts.push(t('library.community.resultCount', { count: totalCount }));
  }
  // The numbers come from the band table, so the copy can't drift from the
  // query. "Any size" is the default and says nothing, though it carries the
  // community-wide climb cap too.
  const sizeBand = COMMUNITY_PLAYLIST_SIZE_BANDS[filters.size];
  if (filters.size !== 'any') {
    if (sizeBand.minClimbs !== undefined && sizeBand.maxClimbs !== undefined) {
      summaryParts.push(t('library.community.sizeBand.range', { min: sizeBand.minClimbs, max: sizeBand.maxClimbs }));
    } else if (sizeBand.maxClimbs !== undefined) {
      summaryParts.push(t('library.community.sizeBand.upTo', { max: sizeBand.maxClimbs }));
    } else if (sizeBand.minClimbs !== undefined) {
      summaryParts.push(t('library.community.sizeBand.atLeast', { min: sizeBand.minClimbs }));
    }
  }
  const summary = summaryParts.join(' · ');

  let listEmpty: ReactElement;
  if (showInitialLoad) {
    listEmpty = (
      <View style={[styles.centered, styles.stateBlock]}>
        <ActivityIndicator size="large" />
      </View>
    );
  } else if (showFirstPageError) {
    listEmpty = (
      <View style={[styles.centered, styles.stateBlock]}>
        <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
        <Text tone="secondary" variant="headline" style={styles.stateTitle}>
          {t('library.community.errors.loadTitle')}
        </Text>
        <Text tone="tertiary" variant="subheadline" style={styles.stateSubtitle}>
          {t('library.community.errors.loadDescription')}
        </Text>
        <PressableSurface
          onPress={refreshScreen}
          accessibilityRole="button"
          accessibilityLabel={t('library.errors.tryAgain')}
          hitSlop={8}
        >
          <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.stateCta}>
            {t('library.errors.tryAgain')}
          </Text>
        </PressableSurface>
      </View>
    );
  } else if (followingOnly) {
    listEmpty = (
      <View style={[styles.centered, styles.stateBlock]}>
        <Icon name="people" size={48} color={systemColors.tertiaryLabel} />
        <Text tone="secondary" variant="headline" style={styles.stateTitle}>
          {t('library.community.emptyFollowing.title')}
        </Text>
        <Text tone="tertiary" variant="subheadline" style={styles.stateSubtitle}>
          {t('library.community.emptyFollowing.description')}
        </Text>
      </View>
    );
  } else if (filtersActive) {
    listEmpty = (
      <View style={[styles.centered, styles.stateBlock]}>
        <Icon name="search" size={48} color={systemColors.tertiaryLabel} />
        <Text tone="secondary" variant="headline" style={styles.stateTitle}>
          {t('library.community.noMatches.title')}
        </Text>
        <Text tone="tertiary" variant="subheadline" style={styles.stateSubtitle}>
          {t('library.community.noMatches.description')}
        </Text>
        <PressableSurface
          onPress={clearFilters}
          accessibilityRole="button"
          accessibilityLabel={t('library.community.noMatches.clearFilters')}
          hitSlop={8}
        >
          <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.stateCta}>
            {t('library.community.noMatches.clearFilters')}
          </Text>
        </PressableSurface>
      </View>
    );
  } else {
    listEmpty = (
      <View style={[styles.centered, styles.stateBlock]}>
        <Icon name="playlist" size={48} color={systemColors.tertiaryLabel} />
        <Text tone="secondary" variant="headline" style={styles.stateTitle}>
          {t('library.community.empty.title')}
        </Text>
        <Text tone="tertiary" variant="subheadline" style={styles.stateSubtitle}>
          {t('library.community.empty.description')}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {browse?.title ? <Stack.Screen options={{ title: browse.title }} /> : null}
      <ReadableColumn style={styles.readableViewport}>
        {fixedBoardType ? null : (
          <View style={styles.scopeRow}>
            <DiscoverScopeCapsule board={activeBoard} width={scopeWidth} widths={widths} onChange={setWidth} />
          </View>
        )}
        <View style={styles.filterBar}>
          <SearchField
            value={searchInput}
            onChangeText={handleSearchChange}
            placeholder={t('library.community.searchPlaceholder')}
            clearAccessibilityLabel={t('library.allPlaylists.clearSearch')}
          />
          {/* Boardsesh makes every mix, so "who made it" has one answer. */}
          {viewerId && !browse?.mixKind ? (
            <SegmentedControl
              options={creatorOptions}
              selectedKey={creatorScope}
              onSelect={setCreator}
              accessibilityLabel={t('library.community.madeByLabel')}
            />
          ) : null}
          <SegmentedControl
            options={sortOptions}
            selectedKey={filters.sort}
            onSelect={setSort}
            accessibilityLabel={t('library.community.sortLabel')}
          />
          {/* A size tile (Short sessions) is the size already. */}
          {browse?.maxClimbs === undefined ? (
            <SegmentedControl
              options={sizeOptions}
              selectedKey={filters.size}
              onSelect={setSize}
              accessibilityLabel={t('library.community.sizeLabel')}
            />
          ) : null}
          {/* No active board, no grade scale to pick from: the chip waits for one. */}
          {grades && grades.length > 0 ? (
            <>
              <PressableSurface
                onPress={toggleGradeRail}
                accessibilityRole="button"
                accessibilityLabel={t('library.community.gradeA11y', {
                  band: gradeBandLabel ?? t('library.community.gradeAny'),
                })}
                accessibilityState={{ expanded: gradeRailOpen }}
                style={[styles.gradeChip, { backgroundColor: systemColors.tertiaryFill }]}
              >
                <Text emphasized variant="subheadline">
                  {t('library.community.gradeLabel')}
                </Text>
                <Text
                  variant="subheadline"
                  numberOfLines={1}
                  color={gradeBandLabel ? brandColors.primary : systemColors.secondaryLabel}
                  style={styles.gradeChipValue}
                >
                  {gradeBandLabel ?? t('library.community.gradeAny')}
                </Text>
                <Icon
                  name={gradeRailOpen ? 'chevron.up' : 'chevron.down'}
                  size={12}
                  color={systemColors.tertiaryLabel}
                />
              </PressableSurface>
              {gradeRailOpen ? (
                <GradeRangeRail
                  grades={grades}
                  bound={gradeBound}
                  onChange={setGradeBound}
                  boardName={boardType}
                  contentInsetLeft={0}
                  contentInsetRight={0}
                />
              ) : null}
            </>
          ) : null}
          {summary.length > 0 ? (
            <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.summary}>
              {summary}
            </Text>
          ) : null}
        </View>

        <FlashList
          data={playlists}
          extraData={rowInvalidation}
          keyExtractor={playlistKey}
          renderItem={renderItem}
          ItemSeparatorComponent={PlaylistListRowSeparator}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          contentContainerStyle={{ paddingBottom: bottomChrome.scrollBottomPadding + spacing[6] }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={pullRefresh.refreshing}
              onRefresh={pullRefresh.onRefresh}
              tintColor={brandColors.primary}
            />
          }
          ListEmptyComponent={listEmpty}
          ListFooterComponent={
            showRefreshError ? (
              <PressableSurface
                style={styles.footer}
                onPress={refetch}
                accessibilityRole="button"
                accessibilityLabel={`${t('library.community.errors.loadTitle')} ${t('library.errors.tryAgain')}`}
              >
                <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footerError}>
                  {t('library.community.errors.loadTitle')}
                </Text>
                <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.footerRetry}>
                  {t('library.errors.tryAgain')}
                </Text>
              </PressableSurface>
            ) : hasLoadMoreError ? (
              <PressableSurface
                style={styles.footer}
                onPress={retryLoadMore}
                accessibilityRole="button"
                accessibilityLabel={`${t('library.community.loadMoreError')} ${t('library.errors.tryAgain')}`}
              >
                <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.footerError}>
                  {t('library.community.loadMoreError')}
                </Text>
                <Text emphasized variant="subheadline" color={systemColors.accent} style={styles.footerRetry}>
                  {t('library.errors.tryAgain')}
                </Text>
              </PressableSurface>
            ) : isLoadingMore || (isLoading && playlists.length > 0 && !pullRefresh.refreshing) ? (
              // The second case is the footer's own refresh retry, which has no
              // pull spinner to show it is working.
              <View style={styles.footer}>
                <ActivityIndicator size="small" />
              </View>
            ) : null
          }
        />
      </ReadableColumn>
    </View>
  );
}

// Drops the empty / error block below the filters toward the optical centre.
const STATE_BLOCK_TOP_INSET = spacing[16];

const styles = StyleSheet.create({
  readableViewport: { flex: 1, minHeight: 0, minWidth: 0 },
  // The capsule row brings its own 16pt gutter.
  scopeRow: { marginTop: spacing[1] },
  flex: {
    flex: 1,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBar: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[2],
    gap: spacing[2],
  },
  summary: {
    paddingTop: spacing[1],
  },
  gradeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: spacing[2],
  },
  gradeChipValue: {
    flex: 1,
  },
  stateBlock: {
    paddingTop: STATE_BLOCK_TOP_INSET,
    paddingHorizontal: spacing[8],
    gap: spacing[2],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateSubtitle: {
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
