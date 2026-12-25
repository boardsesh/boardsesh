import type { Climb } from '@boardsesh/queue';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RefreshControl,
  StyleSheet,
  View,
  type ColorValue,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Appbar } from 'react-native-paper';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ownHeaderRight } from '../../hooks/use-header-actions';
import { usePullRefresh } from '../../hooks/use-pull-refresh';
import { useTypographyStyles } from '../../hooks/use-typography-styles';
import type { PlaylistBoardBanner } from '../../lib/playlists/use-playlist-render-board';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { glassSize } from '../../theme/layout';
import { spacing } from '../../theme/tokens';
import { selectByVariant } from '../../theme/variants';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { CardActionRow } from '../CardActionRow';
import { ButtonSurfaceProvider } from '../Button.surface';
import { MaterialAppbarBackAction } from '../chrome/MaterialAppbarBackAction';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { ProgressiveBlur } from '../ProgressiveBlur';
import { ReadableColumn } from '../ReadableColumn';
import { Text } from '../Text';
import { playlistCoverColors } from '@boardsesh/playlist-covers';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import { usePlaylistCoverGrade, type PlaylistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { createStyles } from './playlist-detail-styles';
import { PlaylistAddToQueueRow } from './PlaylistAddToQueueRow';
import { PlaylistDetailCover } from './PlaylistDetailCover';
import { PlaylistPageHeader } from './PlaylistPageHeader';
import { PlaylistFilterHeaderButton } from './PlaylistFilterHeaderButton';
import { PlaylistPlayHeaderButton } from './PlaylistPlayHeaderButton';
import type { PlaylistDetailEmptyAction, PlaylistDetailViewProps } from './playlist-detail-types';

export type {
  PlaylistDetailEmptyState,
  PlaylistDetailEmptyAction,
  PlaylistDetailHero,
  PlaylistDetailFilterAction,
  PlaylistDetailViewProps,
  PlaylistRowBoard,
} from './playlist-detail-types';

const GRADIENT_START = { x: 0, y: 0 } as const;
const GRADIENT_END = { x: 0, y: 1 } as const;
/** The page's top wash holds the cover colour through the header, then fades out by the cover's foot. */
const PAGE_WASH_LOCATIONS = [0, 0.3, 1] as const;
const NO_COVER_CANDIDATES: readonly PlaylistCoverRender[] = [];
/** Nav-bar height (below the status-bar inset) for the collapsed header — tall
 *  enough to contain the header buttons, so they sit inside the bar rather than
 *  poking out under it. */
const NAV_BAR_HEIGHT = glassSize.standard + spacing[1] * 2;

// FlashList keeps the first visible row in place across data changes by
// default. Here a new sort or filter is new rows, not more of the same: anchoring
// a row that moved down the order scrolled the list away from the top, and
// scrolled the header's native buttons above the screen while it did.
const KEEP_SCROLL_OFFSET_ON_NEW_ROWS = { disabled: true } as const;
const noopRefresh = () => undefined;
// A null custom title lets native-stack fall back to `title`, duplicating the
// name drawn by the hero/collapsed header. Keep a real, empty centre view.
const NO_COVER_GRADE: PlaylistCoverGradeProps = {};

const renderNoHeaderTitle = () => <View collapsable={false} accessible={false} />;

/**
 * Shared hero + paginated climb list for the playlist-detail and
 * smart-playlist-detail screens. Renders the cover header (the Discover round-4
 * grade cover at 240pt: the list's grade range over a gradient of its grade
 * colours with one of its climbs on a tilted plate, or the colour cover for a
 * list with no grades; then the title, the creator and a muted line), then a
 * FlashList of `ClimbListRow`s rendered from `renderBoard`, paginating via
 * `fetchNextPage` as the list nears its end.
 *
 * `renderBoard` is the user's active board for the common case. Rows whose
 * climbs do not fit that board render against their own board config and are
 * dimmed; the play drawer owns the incompatibility message when opened.
 *
 * Two presentations: the Liquid Glass variant runs the page's top under the
 * transparent native header in a wash of the cover's colour; the Material
 * 3 variant swaps in a Paper `Appbar.Header` over a tonal hero band. Both share
 * the cover, the scroll math, FlashList, list state, and row rendering — only
 * the hero chrome + state visuals branch.
 */
export type PlaylistDetailPresentationProps = PlaylistDetailViewProps & {
  renderItem: import('@shopify/flash-list').FlashListProps<Climb>['renderItem'];
  onViewableItemsChanged?: import('@shopify/flash-list').FlashListProps<Climb>['onViewableItemsChanged'];
  isDragging: boolean;
  listPaddingBottom: number;
  onBack: () => void;
  setHeaderOptions: (options: Record<string, unknown>) => void;
  wrapList: (list: ReactNode) => ReactNode;
  loadingRows: ReactNode;
};
export function PlaylistDetailPresentation({
  renderItem,
  onViewableItemsChanged,
  isDragging,
  listPaddingBottom,
  onBack,
  setHeaderOptions,
  wrapList,
  loadingRows,
  hero,
  climbs,
  boardBanner,
  isLoading,
  isFetchingNextPage,
  hasNextPage,
  fetchNextPage,
  onActivateClimb,
  emptyMessage,
  unavailableContent,
  emptyIcon = 'playlist',
  emptyState,
  emptyAction,
  actions,
  editMode = false,
  onEditDetails,
  headerSlot,
  creatorSlot,
  noticeSlot,
  footerSlot,
  onQueueAll,
  pendingQueueAll = null,
  addToQueueCount,
  onRefresh,
  filterBar,
  filterAction,
  scrollResetKey = null,
}: PlaylistDetailPresentationProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('playlists');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors, variant } = useTheme();
  const insets = useSafeAreaInsets();
  const isMaterial = selectByVariant(variant, { material: true, liquidGlass: false });

  // Scroll offset + measured hero-banner height drive the collapsed colour header
  // bar (the playlist colour + centered name) that fades in once the hero scrolls
  // off the top — the Apple Music album-header idiom. The Material branch reuses
  // the same math to fade its app-bar title in as the hero band scrolls away.
  const scrollY = useSharedValue(0);
  const heroBannerHeight = useSharedValue(0);
  const headerBarHeight = insets.top + NAV_BAR_HEIGHT;
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.value = event.nativeEvent.contentOffset.y;
    },
    [scrollY],
  );
  const handleHeroLayout = useCallback(
    (event: LayoutChangeEvent) => {
      heroBannerHeight.value = event.nativeEvent.layout.height;
    },
    [heroBannerHeight],
  );
  // Where the filter bar ends in the list's content, 0 until it is laid out (or
  // when there is none). The header's ≡ button waits until the bar is out of view.
  const filterBarBottom = useSharedValue(0);
  const handleFilterBarLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { y, height } = event.nativeEvent.layout;
      filterBarBottom.value = y + height;
    },
    [filterBarBottom],
  );
  const headerBarStyle = useAnimatedStyle(() => {
    const banner = heroBannerHeight.value;
    if (banner <= 0) {
      return { opacity: 0 };
    }
    // Fully opaque once the banner's bottom edge reaches the bar's bottom.
    const threshold = Math.max(1, banner - headerBarHeight);
    return { opacity: interpolate(scrollY.value, [threshold - 24, threshold], [0, 1], Extrapolation.CLAMP) };
  });

  // How far the list has scrolled, in steps: 0 the hero is in view; 1 the
  // colour header bar has taken over, so action FABs (e.g. follow) swap to their
  // compact icon form and Material fades its app-bar title in; 2 the filter bar
  // under the hero has gone under the header too, so the glass header shows ≡.
  const [scrollStage, setScrollStage] = useState<0 | 1 | 2>(0);
  useAnimatedReaction(
    (): 0 | 1 | 2 => {
      const banner = heroBannerHeight.value;
      if (banner <= 0 || scrollY.value < banner - headerBarHeight) {
        return 0;
      }
      const barBottom = filterBarBottom.value;
      return barBottom > 0 && scrollY.value >= barBottom - headerBarHeight ? 2 : 1;
    },
    (stage, previousStage) => {
      if (stage !== previousStage) {
        runOnJS(setScrollStage)(stage);
      }
    },
  );
  const collapsed = scrollStage >= 1;
  const filterBarScrolledAway = scrollStage === 2;

  // Liquid Glass shows the NATIVE header (HIG Navigation bars): its back button
  // keeps the long-press history menu and the edge-swipe a hand-built chevron
  // can't give. It is transparent over the full-bleed hero, draws no title of its
  // own (the hero, then the collapsed colour bar below, carry the name; `title`
  // still names this screen in the back menu), and hosts the actions as its
  // trailing item. On iOS 26 that item already sits in the bar's Liquid Glass
  // capsule, so the region is declared `glass` and the controls inside drop
  // their own glass instead of stacking it (HIG Materials).
  //
  // Material keeps its in-body app bar, so the native header stays hidden
  // ("header XOR in-body Appbar", theme/variants/README.md).
  // Play: plays the list from its first row (#6667), in the glass header and
  // Material's app bar alike. Hidden on an empty list, behind the switch-board
  // banner (row taps still open the drawer so it can explain the mismatch) and
  // in edit mode. It goes through the row-tap callback, so it follows a row
  // tap's rule: it lights while this phone drives the wall, and previews
  // otherwise.
  //
  // The rows and the callback are read through refs: both change identity as
  // pages land, and the glass header re-sets its native options whenever the
  // handler changes.
  const showPlayAll = climbs.length > 0 && !boardBanner && !editMode;
  const playAllClimbsRef = useRef(climbs);
  playAllClimbsRef.current = climbs;
  const onActivateClimbRef = useRef(onActivateClimb);
  onActivateClimbRef.current = onActivateClimb;
  // `showPlayAll` already hides the button behind the board banner.
  const handleActivateAll = useCallback(() => {
    const first = playAllClimbsRef.current[0];
    if (first) {
      onActivateClimbRef.current(first);
    }
  }, []);

  const headerTitle = hero.name;
  useLayoutEffect(() => {
    if (isMaterial) {
      setHeaderOptions({ headerShown: false, headerRight: undefined });
      return;
    }
    // The ≡ filter button joins the capsule once the filter bar under the hero
    // has scrolled away (the chips it stands in for are out of view); edit mode
    // has no filters to open.
    const filterButton =
      filterBarScrolledAway && filterAction && !editMode ? (
        <PlaylistFilterHeaderButton activeCount={filterAction.activeCount} onPress={filterAction.onPress} />
      ) : null;
    const actionButtons = actions?.(collapsed) ?? null;
    const playButton = showPlayAll ? <PlaylistPlayHeaderButton onPress={handleActivateAll} /> : null;
    setHeaderOptions({
      headerShown: true,
      headerLargeTitle: false,
      headerTransparent: true,
      headerBlurEffect: 'none',
      // iOS 26 dims the scroll view under a transparent bar. The hero runs up under
      // it, so that dim reads as a dark band; the collapsed blur bar below is our
      // own edge effect once the hero scrolls away.
      scrollEdgeEffects: { top: 'hidden' },
      title: headerTitle,
      headerTitle: renderNoHeaderTitle,
      // Keyed on the memoised `actions`, `filterAction` and `collapsed`, never on
      // a rendered node: a fresh element each render would re-set the options on
      // every render. No item at all while there is nothing to show (an empty
      // list, behind the board banner, or edit mode without owner actions): iOS
      // draws an empty glass capsule for an item that renders nothing. `ownHeaderRight` also clears any
      // native bar item.
      ...ownHeaderRight(
        filterButton || actionButtons || playButton
          ? () => (
              <ButtonSurfaceProvider surface="glass">
                {filterButton}
                {actionButtons}
                {playButton}
              </ButtonSurfaceProvider>
            )
          : undefined,
      ),
    });
  }, [
    setHeaderOptions,
    isMaterial,
    headerTitle,
    actions,
    collapsed,
    filterBarScrolledAway,
    filterAction,
    editMode,
    showPlayAll,
    handleActivateAll,
  ]);

  // A new sort or filter lands while the climber is scrolled down past the
  // filter bar: bring them back up to it (the hero just tucked under the bar), so
  // they start at the top of the new order. Higher up there is nothing to do,
  // and the list never scrolls down.
  const listRef = useRef<FlashListRef<Climb>>(null);
  const lastScrollResetKeyRef = useRef(scrollResetKey);
  useEffect(() => {
    if (lastScrollResetKeyRef.current === scrollResetKey) {
      return;
    }
    lastScrollResetKeyRef.current = scrollResetKey;
    const barBottom = filterBarBottom.value;
    const heroTucked = heroBannerHeight.value - headerBarHeight;
    if (barBottom <= 0 || heroTucked <= 0) {
      return;
    }
    if (scrollY.value > barBottom - headerBarHeight && heroTucked < scrollY.value) {
      listRef.current?.scrollToOffset({ offset: heroTucked, animated: false });
    }
  }, [scrollResetKey, filterBarBottom, heroBannerHeight, scrollY, headerBarHeight]);

  const pullRefresh = usePullRefresh(onRefresh ?? noopRefresh);
  const refreshControl = onRefresh ? (
    <RefreshControl
      refreshing={pullRefresh.refreshing}
      onRefresh={pullRefresh.onRefresh}
      tintColor={brandColors.primary}
      // Android draws the spinner over the content; start it below the app bar.
      progressViewOffset={headerBarHeight}
    />
  ) : undefined;

  const loadNextPage = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const handleEndReached = loadNextPage;

  // Cog shown beside the playlist name only in edit mode — opens the
  // edit-details sheet (name / colour / icon / visibility), in the name's colour.
  const renderEditDetailsCog = (color: ColorValue) =>
    editMode && onEditDetails ? (
      <PressableSurface
        onPress={onEditDetails}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t('editClimbs.editDetailsAria')}
        style={styles.heroCog}
      >
        <Icon name="settings" size={22} color={color} />
      </PressableSurface>
    ) : null;

  // The cover's own colour: a graded list's low grade (the gradient's first
  // stop, where the cover starts), else the saved colour tamed (a mix of
  // Boardsesh's keeps its saved colour too until `Playlist` says which kind it
  // is, #8488).
  const coverId = hero.coverId ?? hero.name;
  const coverGrade = usePlaylistCoverGrade(hero.coverGrade ?? NO_COVER_GRADE);
  const gradeColor = coverGrade?.stops[0];
  const baseColor = useMemo(
    () => gradeColor ?? playlistCoverColors({ color: hero.color, playlistId: coverId }).spine,
    [gradeColor, hero.color, coverId],
  );
  const islandFillStyle = useMemo(
    () => ({
      experimental_backgroundImage: `linear-gradient(to bottom, ${baseColor} ${insets.top}px, transparent ${insets.top}px)`,
    }),
    [baseColor, insets.top],
  );

  // Shared list state visuals. The first-page load renders skeleton rows (a far
  // better "shape of what's coming" cue than a bare spinner). Empty + footer are
  // shared; the empty body is variant-aware below.
  const resolveListEmptyComponent = () => {
    if (unavailableContent != null) {
      return <>{unavailableContent}</>;
    }
    if (isLoading) {
      return <View style={styles.skeletonList}>{loadingRows}</View>;
    }
    if (isMaterial) {
      return (
        <MaterialEmptyState
          icon={emptyState?.icon ?? emptyIcon}
          title={emptyState?.title ?? emptyMessage}
          supporting={emptyState?.supporting}
          action={emptyAction}
          titleColor={systemColors.label}
          supportingColor={systemColors.secondaryLabel}
        />
      );
    }
    return (
      <View style={styles.stateContainer}>
        <Icon name={emptyIcon} size={44} color={systemColors.tertiaryLabel} />
        <Text variant="subheadline" style={styles.emptyText}>
          {emptyMessage}
        </Text>
        {emptyState?.supportingOnGlass && emptyState.supporting ? (
          <Text variant="footnote" style={styles.emptyText}>
            {emptyState.supporting}
          </Text>
        ) : null}
        {emptyAction ? (
          <Button
            title={emptyAction.label}
            onPress={emptyAction.onPress}
            size="medium"
            icon={emptyAction.icon}
            style={styles.emptyActionButton}
            ignoreContainerSafeArea
          />
        ) : null}
      </View>
    );
  };
  const listEmptyComponent = resolveListEmptyComponent();

  const resolveListFooterComponent = () => {
    if (isFetchingNextPage) {
      return (
        <View style={styles.footer}>
          <ActivityIndicator size="small" />
        </View>
      );
    }
    if (!hasNextPage && footerSlot) {
      return <>{footerSlot}</>;
    }
    return null;
  };
  const listFooterComponent = resolveListFooterComponent();

  // The filter bar, measured so the header knows when it has scrolled away.
  const filterBarNode = filterBar ? <View onLayout={handleFilterBarLayout}>{filterBar}</View> : null;

  // Switch-board banner shown when the playlist's board differs from the active
  // one. Sits inside the list header so it scrolls with the hero in both variants.
  const bannerNode = boardBanner ? <BoardMismatchBanner banner={boardBanner} systemColors={systemColors} /> : null;

  // Additive bulk queueing, above the discussion row in both variants — a queue
  // action outranks a comment thread. Same four conditions the destructive
  // bulk control uses, plus "the host actually handed us a handler" (withheld
  // when there is no active board, since the board-scoped fetch would be empty).
  const resolveAddToQueueNode = () => {
    if (onQueueAll && climbs.length > 0 && !boardBanner && !editMode) {
      return <PlaylistAddToQueueRow onQueue={onQueueAll} pendingPlacement={pendingQueueAll} count={addToQueueCount} />;
    }
    return null;
  };
  const addToQueueNode = resolveAddToQueueNode();

  // The cover, then the title, the creator and the muted line under it: the
  // same pieces in both variants.
  const coverNode = (
    <PlaylistDetailCover
      coverId={coverId}
      color={hero.color}
      icon={hero.icon}
      candidates={hero.coverCandidates ?? NO_COVER_CANDIDATES}
      pending={hero.coverPending ?? false}
      {...hero.coverGrade}
    />
  );
  // "14 climbs · Saved by 12 climbers".
  const countLine = hero.countLabel ?? t('detail.climbCount', { count: hero.climbCount });
  const mutedLine = [countLine, hero.savedLabel].filter(Boolean).join(' · ');

  // ── Material 3 branch ───────────────────────────────────────────────────────
  if (isMaterial) {
    const accent = brandColors.primary;
    return (
      <View style={[styles.container, { backgroundColor: systemColors.background }]}>
        <ReadableColumn style={styles.container}>
          {wrapList(
            <FlashList
              ref={listRef}
              data={climbs}
              maintainVisibleContentPosition={KEEP_SCROLL_OFFSET_ON_NEW_ROWS}
              renderItem={renderItem}
              onViewableItemsChanged={onViewableItemsChanged}
              keyExtractor={keyExtractor}
              extraData={editMode}
              scrollEnabled={!isDragging}
              onEndReached={handleEndReached}
              onEndReachedThreshold={0.5}
              onScroll={handleScroll}
              scrollEventThrottle={16}
              refreshControl={refreshControl}
              contentContainerStyle={{ paddingBottom: listPaddingBottom }}
              ListHeaderComponent={
                <>
                  <View onLayout={handleHeroLayout} style={styles.materialHero}>
                    <View
                      style={[
                        styles.materialHeroBand,
                        { paddingTop: headerBarHeight + spacing[4], backgroundColor: systemColors.secondaryBackground },
                      ]}
                    >
                      <View style={styles.coverFrame}>{coverNode}</View>
                      <View style={styles.materialHeroNameRow}>
                        <Text
                          variant="title1"
                          emphasized
                          numberOfLines={3}
                          color={systemColors.label}
                          style={styles.materialHeroName}
                        >
                          {hero.name}
                        </Text>
                        {renderEditDetailsCog(systemColors.label)}
                      </View>
                      {creatorSlot}
                      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.materialHeroMeta}>
                        {mutedLine}
                      </Text>
                    </View>
                    {hero.description || hero.subtitle ? (
                      <View style={styles.heroBelow}>
                        {hero.description ? (
                          <Text variant="footnote" numberOfLines={3} color={systemColors.secondaryLabel}>
                            {hero.description}
                          </Text>
                        ) : null}
                        {hero.subtitle ? (
                          <Text variant="footnote" numberOfLines={1} color={systemColors.secondaryLabel}>
                            {hero.subtitle}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                  {noticeSlot}
                  {filterBarNode}
                  {bannerNode}
                  {addToQueueNode}
                  {headerSlot}
                </>
              }
              ListFooterComponent={listFooterComponent}
              ListEmptyComponent={listEmptyComponent}
            />,
          )}
        </ReadableColumn>

        {/* Collapsing M3 top app bar — sits over the hero band; its title fades in
            as the band scrolls under it, then the band's name is hidden behind.
            The wrapper is the absolute layer: Paper sends `style` to the inner bar,
            not to its in-flow root View, which would land below the list. */}
        <View
          style={[
            styles.materialAppbarContainer,
            { paddingTop: insets.top, backgroundColor: systemColors.secondaryBackground },
          ]}
        >
          <Appbar.Header
            statusBarHeight={0}
            mode="small"
            style={{ height: NAV_BAR_HEIGHT, backgroundColor: systemColors.secondaryBackground }}
          >
            <MaterialAppbarBackAction
              onPress={onBack}
              color={systemColors.label as string}
              rippleColor={withAlpha(accent, 0.16)}
              accessibilityLabel={tCommon('ariaLabels.back')}
            />
            <Animated.View style={[styles.materialAppbarTitle, headerBarStyle]}>
              <Appbar.Content title={hero.name} titleStyle={styles.materialAppbarTitleText} />
            </Animated.View>
            {/* The ≡ filter button, then the owner / follow / pin controls. The app bar
              is always present on Material, so we ask for the compact icon form
              (`actions(true)`) — `GlassIconButton` routes to a Paper `IconButton`
              here, fitting the bar. */}
            {filterAction && !editMode ? (
              <PlaylistFilterHeaderButton activeCount={filterAction.activeCount} onPress={filterAction.onPress} />
            ) : null}
            {actions?.(true)}
            {showPlayAll ? (
              <Appbar.Action
                icon="play"
                color={accent as string}
                rippleColor={withAlpha(accent, 0.16)}
                onPress={handleActivateAll}
                accessibilityLabel={t('detail.activateAll')}
              />
            ) : null}
          </Appbar.Header>
        </View>
      </View>
    );
  }

  // ── Liquid Glass branch ──────────────────────────────────────────────────────
  // The page's top: a wash of the cover's spine colour, solid under the header
  // and its buttons, gone by the cover's foot, so the title sits on the page.
  // Tamed, so the header's glass over it stays quiet.
  const pageWash = [baseColor, baseColor, withAlpha(baseColor, 0)] as const;
  // A graded list opens on the page header (H1): the gradient full bleed with
  // the range, the stamp and the climb, fading into the page. The stamp then
  // carries the creator and the save count, so the lines below drop them.
  const pageStamp = coverGrade ? (hero.stamp ?? null) : null;
  const glassMutedLine = pageStamp?.saveCount != null && pageStamp.saveCount > 0 ? countLine : mutedLine;
  const glassCreatorSlot = pageStamp?.creatorName ? null : creatorSlot;

  const header = (
    <View style={styles.hero}>
      {/* Measured: the header bar takes over once the title has gone under it. */}
      <View onLayout={handleHeroLayout}>
        {coverGrade ? (
          <PlaylistPageHeader
            grade={coverGrade}
            candidates={hero.coverCandidates ?? NO_COVER_CANDIDATES}
            pending={hero.coverPending ?? false}
            stamp={pageStamp}
          />
        ) : (
          // Clear the native header's back + action buttons over the wash.
          <View style={[styles.coverWash, { paddingTop: insets.top + spacing[12] + spacing[2] }]}>
            <LinearGradient
              pointerEvents="none"
              colors={pageWash}
              locations={PAGE_WASH_LOCATIONS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={StyleSheet.absoluteFill}
            />
            {coverNode}
          </View>
        )}
        <View style={[styles.heroTitleRow, coverGrade ? styles.heroTitleRowFlush : null]}>
          <Text variant="title1" emphasized numberOfLines={3} color={systemColors.label} style={styles.heroNameFlex}>
            {hero.name}
          </Text>
          {renderEditDetailsCog(systemColors.label)}
        </View>
      </View>
      <View style={styles.heroMeta}>
        {glassCreatorSlot}
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {glassMutedLine}
        </Text>
        {hero.description ? (
          <Text variant="footnote" numberOfLines={3} style={styles.heroDescription}>
            {hero.description}
          </Text>
        ) : null}
        {hero.subtitle ? (
          <Text variant="footnote" numberOfLines={1} style={styles.heroSubtitle}>
            {hero.subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    // The background paints the status-bar / dynamic-island strip in the playlist
    // colour so it is never the bare screen background, even on the first frame
    // before the list lays its full-bleed hero out behind the island. It is a
    // background rather than a sibling view so the list stays the first child:
    // react-native-screens finds the scroll view for `scrollEdgeEffects` by
    // following first children only.
    <View style={[styles.container, islandFillStyle]}>
      <ReadableColumn style={styles.container}>
        {wrapList(
          <FlashList
            ref={listRef}
            data={climbs}
            maintainVisibleContentPosition={KEEP_SCROLL_OFFSET_ON_NEW_ROWS}
            renderItem={renderItem}
            onViewableItemsChanged={onViewableItemsChanged}
            keyExtractor={keyExtractor}
            extraData={editMode}
            scrollEnabled={!isDragging}
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.5}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            // The hero banner is full-bleed and runs up behind the status bar / dynamic
            // island, owning the top inset itself (paddingTop above). Both props are
            // needed so iOS doesn't inset the content down on the first frame (which
            // would briefly expose the screen background behind the island).
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            refreshControl={refreshControl}
            contentContainerStyle={{ paddingBottom: listPaddingBottom }}
            ListHeaderComponent={
              <>
                {header}
                {noticeSlot}
                {filterBarNode}
                {bannerNode}
                {addToQueueNode}
                {headerSlot}
              </>
            }
            ListFooterComponent={listFooterComponent}
            ListEmptyComponent={listEmptyComponent}
          />,
        )}
      </ReadableColumn>

      {/* Collapsed header bar — a progressive blur (matching the tabs' chrome)
          carrying the centered name, fading in once the hero scrolls off. Sits
          under the transparent native header and its buttons. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.headerBar, { height: headerBarHeight, paddingTop: insets.top }, headerBarStyle]}
      >
        <ProgressiveBlur style={StyleSheet.absoluteFill} />
        <View style={styles.headerBarRow}>
          <Text variant="headline" numberOfLines={1} color={systemColors.label} style={styles.headerBarTitle}>
            {hero.name}
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

/** Centered Material empty state: tonal icon + headline + supporting copy, plus
 *  an optional CTA. */
function MaterialEmptyState({
  icon,
  title,
  supporting,
  action,
  titleColor,
  supportingColor,
}: {
  icon: IconName;
  title: string;
  supporting?: string;
  action?: PlaylistDetailEmptyAction;
  titleColor: ColorValue;
  supportingColor: ColorValue;
}) {
  const styles = useTypographyStyles(createStyles);
  return (
    <View style={styles.stateContainer}>
      <View accessibilityRole="image" accessibilityLabel={title}>
        <Icon name={icon} size={48} color={supportingColor} />
      </View>
      <Text variant="headline" color={titleColor} style={styles.materialEmptyTitle}>
        {title}
      </Text>
      {supporting ? (
        <Text variant="subheadline" color={supportingColor} style={styles.materialEmptySupporting}>
          {supporting}
        </Text>
      ) : null}
      {action ? (
        <Button
          title={action.label}
          onPress={action.onPress}
          size="medium"
          icon={action.icon}
          style={styles.emptyActionButton}
          ignoreContainerSafeArea
        />
      ) : null}
    </View>
  );
}

/** Switch-board banner for a playlist whose board differs from the active one:
 *  a board glyph + the prompt, then a filled CTA into `/boards` at the trailing edge. */
function BoardMismatchBanner({
  banner,
  systemColors,
}: {
  banner: PlaylistBoardBanner;
  systemColors: {
    secondaryBackground: ColorValue;
    label: ColorValue;
    secondaryLabel: ColorValue;
    separator: ColorValue;
  };
}) {
  const styles = useTypographyStyles(createStyles);
  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: systemColors.secondaryBackground, borderColor: systemColors.separator },
      ]}
    >
      <View style={styles.bannerRow}>
        <Icon name="boards.fill" size={22} color={systemColors.secondaryLabel} />
        <View style={styles.bannerText}>
          <Text variant="subheadline" color={systemColors.label} style={styles.bannerTitle}>
            {banner.title}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {banner.subtitle}
          </Text>
        </View>
      </View>
      {/* The banner scrolls with the list, so its native button can sit above
          the screen; without this it keeps the top safe-area inset and draws
          its label below its own frame once scrolled back. */}
      <CardActionRow
        primary={{ title: banner.cta, onPress: banner.onPress, size: 'medium', ignoreContainerSafeArea: true }}
      />
    </View>
  );
}

const keyExtractor = (climb: Climb) => climb.uuid;
