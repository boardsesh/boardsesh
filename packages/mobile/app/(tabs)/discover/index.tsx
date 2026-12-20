import { getBoardCapabilities } from '@boardsesh/board-config';
import type { DiscoverablePlaylist, Playlist, SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import {
  buildCommunityPlaylistsInput,
  DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
  type CommunityPlaylistsInput,
  useCommunityPlaylists,
  usePlaylistMutations,
  usePlaylistScopeCounts,
  useMyDraftClimbCount,
  useSmartPlaylistCounts,
  useUserPlaylists,
  type CommunityPlaylistFilters,
} from '@boardsesh/playlists-react';
import { playlistMixKind } from '@boardsesh/playlist-covers';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FAB } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DiscoverCustomizeButton } from '../../../src/components/playlist/DiscoverCustomizeButton';
import { DiscoverTopChrome } from '../../../src/components/chrome';
import { iconMap } from '../../../src/components/icon-map';
import { TabBarHideFollower } from '../../../src/components/navigation/TabBarHideFollower';
import { PlaylistFormSheet, type PlaylistFormValues } from '../../../src/components/playlist';
import { DiscoverHeroSection } from '../../../src/components/playlist/DiscoverHeroSection';
import { DiscoverLibraryView } from '../../../src/components/playlist/DiscoverLibraryView';
import {
  DiscoverPlaylistCard,
  DiscoverPlaylistQuickTile,
  DiscoverSmartPlaylistCard,
  DiscoverSmartQuickTile,
} from '../../../src/components/playlist/DiscoverPlaylistCard';
import {
  DiscoverQuickGrid,
  DiscoverQuickGridLink,
  type DiscoverQuickGridTile,
} from '../../../src/components/playlist/DiscoverQuickGrid';
import { DiscoverScopeCapsule } from '../../../src/components/playlist/DiscoverScopeCapsule';
import { DiscoverScopeLadder } from '../../../src/components/playlist/DiscoverScopeLadder';
import { DiscoverSetterShelf, type DiscoverSetter } from '../../../src/components/playlist/DiscoverSetterShelf';
import type { PlaylistCardSize, PlaylistCardTextSource } from '../../../src/components/playlist/playlist-card-layout';
import { PlaylistShelf } from '../../../src/components/playlist/PlaylistShelf';
import { useBottomChromeMetrics } from '../../../src/hooks/use-bottom-chrome-metrics';
import { useHasBeenFocused } from '../../../src/hooks/use-has-been-focused';
import { useHideOnScroll } from '../../../src/hooks/use-hide-on-scroll';
import { useNativeRootHeader } from '../../../src/hooks/use-native-root-header';
import { offlineReasonFor } from '../../../src/hooks/use-offline-query-state';
import { usePlaylistGradeBand } from '../../../src/hooks/use-playlist-grade-band';
import { usePullRefresh } from '../../../src/hooks/use-pull-refresh';
import { useScrollEdgeBackdrop } from '../../../src/hooks/use-scroll-edge-backdrop';
import { useUserReadRefresh } from '../../../src/hooks/use-user-read-refresh';
import { trackPlaylistMadePublic } from '../../../src/lib/analytics-playlist';
import { useConnectivity } from '../../../src/lib/connectivity/use-connectivity';
import {
  buildQuickGridTiles,
  discoverMutedLine,
  generatedPlaylistDisplay,
  mixesForBoard,
  mixesNeedingSize,
  mixGroupKey,
  mixKindKey,
  mixSizeName,
  type MixPreference,
  PERSONAL_SMART_PLAYLIST_TYPES,
  pickDiscoverHero,
  QUICK_GRID_LIMIT,
  quickGridTileKey,
  RECOMMENDED_SMART_PLAYLIST_TYPES,
  withoutRepeatedLists,
} from '../../../src/lib/discover/discover-hub-model';
import { buildDiscoverLadder, isDiscoverLadderNeeded } from '../../../src/lib/discover/discover-ladder';
import {
  MORE_FROM_BOARDSESH_EXCLUDED_KINDS,
  NEW_BENCHMARKS_SHELF_PAGE_SIZE,
  newBenchmarksCardTitle,
  newBenchmarksShelfInput,
  newBenchmarksTerm,
  orderNewBenchmarkLists,
  scopeHasNewBenchmarks,
} from '../../../src/lib/discover/discover-new-benchmarks';
import {
  discoverBrandLabel,
  discoverLayoutLabel,
  useDiscoverScope,
  widenedBoardLabel,
  type DiscoverScope,
} from '../../../src/lib/discover/discover-scope';
import { useDiscoverSectionLayout, type DiscoverSectionId } from '../../../src/lib/discover/discover-sections';
import { reportHandledError } from '../../../src/lib/error-reporting';
import { useProfile, useSetterAvatars, useSetterStats } from '../../../src/lib/graphql/hooks';
import { useActiveBoard } from '../../../src/lib/graphql/use-active-board';
import { useAuthToken } from '../../../src/lib/graphql/use-auth-token';
import {
  DISCOVER_MIXES_WITH_COVERS,
  DISCOVER_PLAYLISTS_WITH_COVER,
  GET_LIBRARY_PLAYLISTS_WITH_COVER,
  GET_OWN_PLAYLISTS_WITH_COVER,
} from '../../../src/lib/graphql/operations';
import {
  playlistCoverRenderProps,
  resolvePlaylistCoverRender,
  type PlaylistCoverRender,
} from '../../../src/lib/playlists/playlist-cover-board';
import { playlistCoverAngle, playlistCoverGradeProps } from '../../../src/lib/playlists/playlist-cover-grade';
import { captionAngle, captionGrade, discoverCardStamp } from '../../../src/lib/discover/discover-card-social';
import type { PlaylistRenderBoard } from '../../../src/lib/playlists/use-playlist-render-board';
import { SMART_PLAYLISTS, smartPlaylistHref, type SmartPlaylistPresentation } from '../../../src/lib/smart-playlists';
import { useAuth } from '../../../src/providers/auth-provider';
import { useTheme } from '../../../src/providers/theme-provider';
import { useToast } from '../../../src/providers/toast-provider';
import { spacing } from '../../../src/theme/tokens';
import { selectByVariant } from '../../../src/theme/variants';

/** How many setters "Setters on {layout}" shows. */
const SETTER_LIMIT = 12;
const SHELF_PAGE_SIZE = 10;
/**
 * The ladder's "You have N private playlists here" reads the climber's owned
 * playlists on this scope in one request: the server's page cap. The quick grid
 * only asks for six, so its rows would undercount.
 */
const OWNED_COUNT_PAGE_SIZE = 500;

const POPULAR_FILTERS: CommunityPlaylistFilters = { ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS, sort: 'popular' };
const NEW_FILTERS: CommunityPlaylistFilters = { ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS, sort: 'recent' };
const FOLLOWING_FILTERS: CommunityPlaylistFilters = {
  ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
  sort: 'recent',
  creator: 'following',
};

/** No widened shelf, nothing to size: one shared empty set keeps the memo stable. */
const NO_SIZED_MIXES: ReadonlySet<string> = new Set();
const SMART_BY_TYPE = new Map(SMART_PLAYLISTS.map((preset) => [preset.type, preset]));

/** A card on "More from Boardsesh": one of Boardsesh's nightly lists, or a smart list it picks for the climber. */
type MoreCard =
  | { kind: 'playlist'; playlist: DiscoverablePlaylist }
  | { kind: 'smart'; preset: SmartPlaylistPresentation };

function moreCardKey(card: MoreCard): string {
  return card.kind === 'smart' ? `smart:${card.preset.type}` : card.playlist.uuid;
}

function playlistKey(playlist: { uuid: string }): string {
  return playlist.uuid;
}

/**
 * The playlists Boardsesh builds for a board (the nightly cohort lists), on the
 * same width as the community shelves. Most saved first, like the web
 * directory's "Rebuilt every night" row. No size band: these are never scratch
 * lists or exports. The new-benchmarks lists have their own shelf.
 */
function madeByBoardseshInput(boardType: string | undefined, layoutId: number | undefined): CommunityPlaylistsInput {
  return {
    generatedRecommendation: true,
    excludeGeneratedKinds: MORE_FROM_BOARDSESH_EXCLUDED_KINDS,
    sortBy: 'popular',
    ...(boardType !== undefined && { boardType }),
    ...(layoutId !== undefined && { layoutId }),
  };
}

/** The viewer's own playlists never belong on a community shelf. */
function withoutOwn(playlists: DiscoverablePlaylist[], userId: string | null): DiscoverablePlaylist[] {
  return userId ? playlists.filter((playlist) => playlist.creatorId !== userId) : playlists;
}

/** "Kilter Original", "Kilter" or null (every board): what a shelf title names. */
function scopeName(scope: DiscoverScope, boardName: string | null | undefined): string | null {
  if (scope.width === 'all' || !scope.boardType) {
    return null;
  }
  if (scope.width === 'brand') {
    return discoverBrandLabel(scope.boardType);
  }
  return discoverLayoutLabel(scope.boardType, scope.layoutId ?? 0, boardName);
}

/** "40°": a Boardsesh list's byline, the angle it was built at. */
function angleLabel(angle: number | null): string | null {
  return angle === null ? null : `${angle}°`;
}

export default function DiscoverLibrary() {
  const nativeRootHeader = useNativeRootHeader();
  const { t } = useTranslation('playlists');
  const { brandColors, variant } = useTheme();
  const isMaterial = selectByVariant(variant, { material: true, liquidGlass: false });
  const bottomChrome = useBottomChromeMetrics();
  // The FAB only renders on Material. `fixedFooterBottom` is measured from the
  // screen's floor: the bar's top edge where the JS tab bar sits in flow, the
  // window bottom where the Android phone bar overlays the tab root (then it
  // carries the bar's height). On top of that, the MiniPlayer card while one
  // shows and the rest-timer pill while it is armed (see bottom-chrome-metrics).
  // 16dp gap on top. It follows the bar down when the bar hides on scroll
  // (`TabBarHideFollower`).
  const createFabBottom = bottomChrome.fixedFooterBottom + spacing[4];
  const insets = useSafeAreaInsets();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: token = null, isLoading: tokenLoading } = useAuthToken();
  const { data: profile, isLoading: profileLoading } = useProfile();
  const { data: activeBoard, isLoading: activeBoardLoading } = useActiveBoard();
  const queryClient = useQueryClient();
  // The board covers draw a list's climbs on when they fit it, so a cover
  // matches the climb list and shares its cached render.
  // Keyed on the board's fields, not the object: a refetched board record with
  // the same wall must not re-render every card.
  const coverBoardName = activeBoard?.boardType;
  const coverBoardLayoutId = activeBoard?.layoutId;
  const coverBoardSizeId = activeBoard?.sizeId;
  const coverBoardSetIds = activeBoard?.setIds;
  const coverBoardAngle = activeBoard?.angle;
  const coverBoard = useMemo<PlaylistRenderBoard | null>(() => {
    if (
      coverBoardName != null &&
      coverBoardLayoutId != null &&
      coverBoardSizeId != null &&
      coverBoardSetIds != null &&
      coverBoardAngle != null
    ) {
      return {
        boardName: coverBoardName,
        layoutId: coverBoardLayoutId,
        sizeId: coverBoardSizeId,
        setIds: coverBoardSetIds,
        angle: coverBoardAngle,
      };
    }
    return null;
  }, [coverBoardName, coverBoardLayoutId, coverBoardSizeId, coverBoardSetIds, coverBoardAngle]);

  const userId = profile?.id ?? null;
  // NativeTabs mounts every tab at launch; Discover's reads wait for its first
  // focus (see useHasBeenFocused). A null token disables the token-gated hooks.
  const hasBeenFocused = useHasBeenFocused();
  const effectiveToken = isAuthenticated && hasBeenFocused ? token : null;

  // The scope capsule sets how wide every shelf looks: the active board's layout
  // (the default), every layout of its board type, or every board. It never
  // changes the active board; the board pill does that. With no board yet the
  // shelves are unscoped, so a signed-out or new climber still sees playlists.
  const { scope, widths, setWidth } = useDiscoverScope(activeBoard);
  const scopeBoardType = scope.boardType;
  const scopeLayoutId = scope.layoutId;
  const scopeWidth = scope.width;
  const widened = scopeWidth !== 'layout';
  const shelfScopeName = scopeName(scope, activeBoard?.name);

  // Which sections show, in the climber's order (Settings › Discover). A hidden
  // section never starts its query.
  const sectionLayout = useDiscoverSectionLayout();
  const showGrid = sectionLayout.visible.yourPlaylists;
  const showPick = sectionLayout.visible.pick;
  const showMore = sectionLayout.visible.moreFromBoardsesh;
  const showNewBenchmarks = sectionLayout.visible.newBenchmarks;
  const showPopular = sectionLayout.visible.popular;
  const showSetters = sectionLayout.visible.setters;
  const showNew = sectionLayout.visible.new;
  const showFollowing = sectionLayout.visible.following;

  // Held back until the stored active board has been read, so a cold start
  // doesn't fetch every board's playlists and throw the page away when the
  // board arrives.
  const boardSettled = hasBeenFocused && !activeBoardLoading;
  // The community shelves leave the viewer's own playlists out on the server,
  // so they wait until the viewer is known (or the profile read gave up).
  const viewerSettled = !authLoading && (!isAuthenticated || !profileLoading);
  const communityReady = boardSettled && viewerSettled;

  // Measured top-chrome height so the scroll content clears the floating islands
  // (seeded to the safe-area top + a row, like the Climbs list).
  const [chromeHeight, setChromeHeight] = useState(() => (nativeRootHeader ? 0 : insets.top + 56));
  // Tells the Material app bar when the shelves have scrolled under it. `list`
  // stays undefined, and the ScrollView listener-free, until a bar attaches.
  const scrollEdge = useScrollEdgeBackdrop();
  // The Android nav bar hides as the page scrolls down (`useHideOnScroll`).
  const handleScroll = useHideOnScroll(scrollEdge.list?.listProps.onScroll);

  // Smart-list counts feed the quick grid (the climber's own smart lists) and
  // More from Boardsesh (the ones Boardsesh picks for them).
  const smartCountsWanted = showGrid || showMore;
  const {
    data: smartCounts,
    isLoading: smartCountsQueryLoading,
    isError: smartCountsQueryError,
    refetch: refetchSmartCounts,
  } = useSmartPlaylistCounts({
    token: smartCountsWanted ? effectiveToken : null,
    tokenLoading,
    isAuthenticated: isAuthenticated && smartCountsWanted,
  });
  const { data: myDraftCount = 0 } = useMyDraftClimbCount({
    token: smartCountsWanted ? effectiveToken : null,
    tokenLoading,
    isAuthenticated: isAuthenticated && smartCountsWanted,
  });
  const smartCountsLoading = smartCountsWanted && smartCountsQueryLoading;
  const smartCountsError = smartCountsWanted && smartCountsQueryError;

  // The quick grid: what the climber saved on this scope (their own pinned
  // playlists included) plus how many more they saved on other boards, then
  // their own playlists. Six of each is all the grid can show.
  const gridToken = showGrid && boardSettled ? effectiveToken : null;
  const {
    playlists: savedPlaylists,
    totalCount: savedTotal,
    otherBoardsCount: savedOtherBoardsCount,
    isLoading: savedLoading,
    hasError: savedError,
    refetch: refetchSaved,
  } = useUserPlaylists({
    token: gridToken,
    source: 'SAVED',
    countOtherBoards: true,
    boardType: scopeBoardType,
    layoutId: scopeLayoutId,
    pageSize: QUICK_GRID_LIMIT,
    document: GET_LIBRARY_PLAYLISTS_WITH_COVER,
  });
  const {
    playlists: ownPlaylists,
    totalCount: ownTotal,
    isLoading: ownPlaylistsLoading,
    hasError: ownError,
    refetch: refetchOwn,
  } = useUserPlaylists({
    token: gridToken,
    boardType: scopeBoardType,
    layoutId: scopeLayoutId,
    pageSize: QUICK_GRID_LIMIT,
    document: GET_OWN_PLAYLISTS_WITH_COVER,
  });
  // The hook reports "not loading" while it has no token, so the wait for the
  // active board has to count as loading here or the grid would flash empty.
  const ownLoading = showGrid && (ownPlaylistsLoading || (isAuthenticated && activeBoardLoading));
  const savedOtherBoards = savedOtherBoardsCount ?? 0;

  // My climbs holds drafts too (its Drafts side), so a climber with only drafts
  // still gets its tile.
  const smartCountsByType = useMemo(
    () =>
      new Map(
        (smartCounts ?? []).map((smartCount) => [
          smartCount.type,
          smartCount.count + (smartCount.type === 'CREATED_CLIMBS' ? myDraftCount : 0),
        ]),
      ),
    [smartCounts, myDraftCount],
  );

  const gridTiles = useMemo(() => {
    if (!showGrid || !isAuthenticated) {
      return [];
    }
    return buildQuickGridTiles<Playlist>({
      saved: savedPlaylists,
      own: ownPlaylists,
      // Until the counts land, no smart list: a tile that later says "0 climbs"
      // would shuffle the grid.
      smart:
        smartCounts == null
          ? []
          : PERSONAL_SMART_PLAYLIST_TYPES.map((type) => ({ type, count: smartCountsByType.get(type) ?? 0 })),
    });
  }, [showGrid, isAuthenticated, savedPlaylists, ownPlaylists, smartCounts, smartCountsByType]);
  const gridPlaylistCount = gridTiles.filter((tile) => tile.kind !== 'smart').length;
  // "All your playlists" only when the grid could not show them all.
  // Saved includes the climber's own pinned playlists, which the grid shows once,
  // so compare what was loaded with what was drawn, then whether more pages exist.
  const hasMoreOwnPlaylists =
    savedPlaylists.length + ownPlaylists.length > gridPlaylistCount ||
    savedTotal > savedPlaylists.length ||
    ownTotal > ownPlaylists.length;

  // The community shelves. One stream each, so each paginates on its own.
  const communityContext = useMemo(
    () => ({ viewerId: userId, boardType: scopeBoardType, layoutId: scopeLayoutId }),
    [userId, scopeBoardType, scopeLayoutId],
  );
  const popularInput = useMemo(
    () => buildCommunityPlaylistsInput(POPULAR_FILTERS, communityContext),
    [communityContext],
  );
  const newInput = useMemo(() => buildCommunityPlaylistsInput(NEW_FILTERS, communityContext), [communityContext]);
  const followingInput = useMemo(
    () => buildCommunityPlaylistsInput(FOLLOWING_FILTERS, communityContext),
    [communityContext],
  );
  const popular = useCommunityPlaylists({
    input: popularInput,
    pageSize: SHELF_PAGE_SIZE,
    document: DISCOVER_PLAYLISTS_WITH_COVER,
    enabled: showPopular && communityReady,
  });
  const fresh = useCommunityPlaylists({
    input: newInput,
    pageSize: SHELF_PAGE_SIZE,
    document: DISCOVER_PLAYLISTS_WITH_COVER,
    enabled: showNew && communityReady,
  });
  const following = useCommunityPlaylists({
    input: followingInput,
    pageSize: SHELF_PAGE_SIZE,
    document: DISCOVER_PLAYLISTS_WITH_COVER,
    enabled: showFollowing && communityReady && isAuthenticated,
  });
  // Widened, a card names its board instead of its creator, so one climber's
  // "Kids" on two layouts reads as two lists and both stay.
  const repeatBoardOf = useCallback(
    (playlist: DiscoverablePlaylist) => (widened ? widenedBoardLabel(playlist, activeBoard) : null),
    [widened, activeBoard],
  );
  const popularItems = useMemo(
    () => withoutRepeatedLists(withoutOwn(popular.playlists, userId), repeatBoardOf),
    [popular.playlists, userId, repeatBoardOf],
  );
  const newItems = useMemo(
    () => withoutRepeatedLists(withoutOwn(fresh.playlists, userId), repeatBoardOf),
    [fresh.playlists, userId, repeatBoardOf],
  );
  const followingItems = following.playlists;

  // Made by Boardsesh: the lists Boardsesh rebuilds every night, on this width.
  // The pick comes off the top; the rest lead More from Boardsesh.
  const madeWanted = showPick || showMore;
  const madeInput = useMemo(() => madeByBoardseshInput(scopeBoardType, scopeLayoutId), [scopeBoardType, scopeLayoutId]);
  const madeByBoardsesh = useCommunityPlaylists({
    input: madeInput,
    pageSize: SHELF_PAGE_SIZE,
    document: DISCOVER_MIXES_WITH_COVERS,
    enabled: madeWanted && communityReady,
  });
  const madeItems = madeByBoardsesh.playlists;
  // What makes one Boardsesh list fit the climber: their board's size, then its angle.
  const activeBoardType = activeBoard?.boardType;
  const activeLayoutId = activeBoard?.layoutId;
  const activeBoardSizeId = activeBoard?.sizeId;
  const activeAngle = activeBoard?.angle;
  const mixPreference = useMemo<MixPreference>(
    () => ({
      angle: activeAngle,
      board:
        activeBoardType != null && activeLayoutId != null && activeBoardSizeId != null
          ? { boardType: activeBoardType, layoutId: activeLayoutId, sizeId: activeBoardSizeId }
          : null,
    }),
    [activeBoardType, activeLayoutId, activeBoardSizeId, activeAngle],
  );
  const hero = useMemo(
    // From the first page only: a later page loading as the shelf scrolls must
    // never swap the pick under the climber.
    () => (showPick ? pickDiscoverHero(madeItems.slice(0, SHELF_PAGE_SIZE), mixPreference) : null),
    [showPick, madeItems, mixPreference],
  );
  const moreCards = useMemo<MoreCard[]>(() => {
    if (!showMore) {
      return [];
    }
    // Boardsesh builds each kind at several sizes and angles, and "Fresh, Hidden
    // Gems, Fresh" read as a repeat. At layout width: one list per kind, for the
    // climber's size and angle. Widened: one per kind and board size, each saying
    // its size when two would read the same. The pick's group stays off too, so a
    // later page can't add a second Crowd Favorites.
    const groupOf = widened ? mixGroupKey : mixKindKey;
    const heroGroup = hero ? groupOf(hero) : null;
    const cohortCards: MoreCard[] = mixesForBoard(madeItems, mixPreference, groupOf)
      .filter((playlist) => groupOf(playlist) !== heroGroup)
      .map((playlist) => ({ kind: 'playlist', playlist }));
    // A smart list Boardsesh picks for this climber, once it has climbs for them.
    const smartCards: MoreCard[] =
      isAuthenticated && userId
        ? RECOMMENDED_SMART_PLAYLIST_TYPES.flatMap((type) => {
            const preset = SMART_BY_TYPE.get(type);
            return preset && (smartCountsByType.get(type) ?? 0) > 0 ? [{ kind: 'smart' as const, preset }] : [];
          })
        : [];
    return [...cohortCards, ...smartCards];
  }, [showMore, widened, madeItems, mixPreference, hero, isAuthenticated, userId, smartCountsByType]);

  // New benchmarks: Boardsesh's lists of the newest benchmarks, one per layout
  // and angle, on this width. The climber's own board's list leads and is the
  // shelf's See all. Never asked for a spray wall, which has no benchmarks.
  const newBenchmarksWanted = showNewBenchmarks && scopeHasNewBenchmarks(scope);
  const activeSizeId = activeBoard?.sizeId;
  const newBenchmarksInput = useMemo(
    () =>
      newBenchmarksShelfInput({ width: scopeWidth, boardType: scopeBoardType, layoutId: scopeLayoutId }, activeSizeId),
    [scopeWidth, scopeBoardType, scopeLayoutId, activeSizeId],
  );
  const newBenchmarks = useCommunityPlaylists({
    input: newBenchmarksInput,
    pageSize: NEW_BENCHMARKS_SHELF_PAGE_SIZE,
    document: DISCOVER_PLAYLISTS_WITH_COVER,
    enabled: newBenchmarksWanted && communityReady,
  });
  const newBenchmarksShelf = useMemo(
    () =>
      orderNewBenchmarkLists(
        newBenchmarksWanted ? newBenchmarks.playlists : [],
        activeBoardType !== undefined && activeLayoutId !== undefined && activeAngle !== undefined
          ? { boardType: activeBoardType, layoutId: activeLayoutId, angle: activeAngle }
          : null,
      ),
    [newBenchmarksWanted, newBenchmarks.playlists, activeBoardType, activeLayoutId, activeAngle],
  );
  const newBenchmarkItems = newBenchmarksShelf.lists;
  const ownBoardNewBenchmarks = newBenchmarksShelf.ownBoardList;

  // "Setters on {layout}": the people behind the board's climbs, as circles.
  const settersEnabled = showSetters && hasBeenFocused && !!activeBoard;
  const settersInput = useMemo(
    () => ({
      boardName: activeBoard?.boardType ?? '',
      layoutId: activeBoard?.layoutId ?? 0,
      sizeId: activeBoard?.sizeId ?? 0,
      setIds: activeBoard?.setIds ?? '',
      angle: activeBoard?.angle ?? 0,
      // A circle opens the setter's page, which lists every angle on an
      // angle-bound board (`setterPlaylistInput`, #5642), so the count under it has to as well.
      ...(activeBoard && getBoardCapabilities(activeBoard.boardType).angleBoundClimbs ? { crossAngleStats: true } : {}),
    }),
    [activeBoard],
  );
  const setterStats = useSetterStats(settersInput, settersEnabled);
  const setters = useMemo<DiscoverSetter[]>(
    () =>
      (settersEnabled ? (setterStats.data ?? []) : [])
        .filter((setter) => setter.climbCount > 0)
        .slice(0, SETTER_LIMIT)
        .map((setter) => ({ username: setter.setterUsername, climbCount: setter.climbCount })),
    [setterStats.data, settersEnabled],
  );
  // Their Boardsesh photos, network only: the circles stay monograms offline.
  const setterNames = useMemo(() => setters.map((setter) => setter.username), [setters]);
  const setterAvatars = useSetterAvatars(activeBoard?.boardType, setterNames, settersEnabled);
  const settersLoading = settersEnabled && setterStats.isLoading;
  const settersError = settersEnabled && setterStats.isError;
  const refetchSetters = setterStats.refetch;

  // The empty-state ladder reads the first visible community shelf's total. A
  // shelf still loading (or failed) says nothing yet.
  const resolveLadderShelf = () => {
    if (showPopular) {
      return popular;
    }
    if (showNew) {
      return fresh;
    }
    return null;
  };
  const ladderShelf = resolveLadderShelf();
  const resolveLadderShelfCount = () => {
    if (ladderShelf && communityReady && !ladderShelf.isLoading && !ladderShelf.hasError) {
      return ladderShelf.totalCount;
    }
    return null;
  };
  const ladderShelfCount = resolveLadderShelfCount();
  const ladderNeeded = !!activeBoard && isDiscoverLadderNeeded(scopeWidth, ladderShelfCount);
  const { data: scopeCounts } = usePlaylistScopeCounts({
    boardType: activeBoard?.boardType,
    layoutId: activeBoard?.layoutId,
    enabled: ladderNeeded,
  });

  // The climber's own playlists on this scope, read whole only while the ladder
  // shows, for "You have N private playlists here".
  const { playlists: ownedOnScope, refetch: refetchOwnedOnScope } = useUserPlaylists({
    token: ladderNeeded && boardSettled ? effectiveToken : null,
    boardType: scopeBoardType,
    layoutId: scopeLayoutId,
    pageSize: OWNED_COUNT_PAGE_SIZE,
  });
  const privatePlaylists = useMemo(
    () => (ladderNeeded ? ownedOnScope.filter((playlist) => !playlist.isPublic) : []),
    [ladderNeeded, ownedOnScope],
  );

  const ladder = useMemo(
    () =>
      buildDiscoverLadder({
        width: scopeWidth,
        shelfCount: activeBoard ? ladderShelfCount : null,
        counts: scopeCounts,
        privatePlaylistCount: isAuthenticated ? privatePlaylists.length : 0,
        boardType: activeBoard?.boardType,
      }),
    [scopeWidth, activeBoard, ladderShelfCount, scopeCounts, isAuthenticated, privatePlaylists.length],
  );

  const goToPlaylist = useCallback((uuid: string) => {
    router.push(`/(tabs)/discover/${uuid}`);
  }, []);

  const goToSmartPlaylist = useCallback((smartPlaylistType: SmartPlaylistType) => {
    router.push(smartPlaylistHref(smartPlaylistType, 'discover'));
  }, []);

  // Discover's own copy of the setter route, so the list opens in this stack and
  // Back returns here instead of into the Climbs tab.
  const goToSetterPlaylist = useCallback((username: string) => {
    router.push({ pathname: '/(tabs)/discover/setter/[username]', params: { username } });
  }, []);

  const { showToast } = useToast();
  const { createPlaylist } = usePlaylistMutations();

  // Create flow — needs a board (boardType + layoutId). Use the active board (the
  // pill's selection); with none, guide the user to pick one first (mirrors web's
  // "select a board").
  const createBoard = useMemo(
    () => (activeBoard ? { boardType: activeBoard.boardType, layoutId: activeBoard.layoutId } : null),
    [activeBoard],
  );

  const [createVisible, setCreateVisible] = useState(false);
  const [creating, setCreating] = useState(false);
  // Create failures surface INLINE in the sheet (its error slot), not via a root
  // toast — a toast fired while the native sheet is open renders behind it and is
  // invisible. The sheet stays open on failure so the user can fix and retry.
  const [createError, setCreateError] = useState<string | null>(null);

  const handleCreatePress = useCallback(() => {
    if (!createBoard) {
      showToast(t('bottomTabBar.selectBoardForPlaylist'), 'info');
      router.push('/boards');
      return;
    }
    setCreateError(null);
    setCreateVisible(true);
  }, [createBoard, showToast, t]);

  const handleCreateSubmit = useCallback(
    async (values: PlaylistFormValues) => {
      if (!createBoard) {
        return;
      }
      setCreating(true);
      setCreateError(null);
      try {
        const created = await createPlaylist({
          boardType: createBoard.boardType,
          layoutId: createBoard.layoutId,
          name: values.name,
          description: values.description,
          color: values.color,
          icon: values.icon,
          // CreatePlaylistInput has no isPublic; the audience is the whole answer.
          ...(values.privacy ? { privacy: values.privacy } : {}),
        });
        if (created.isPublic) {
          trackPlaylistMadePublic('create', created.boardType);
        }
        setCreateVisible(false);
        showToast(t('bottomTabBar.createdPlaylistToast', { name: created.name }), 'success');
        // refetchOwn() only refreshes useUserPlaylists' own useState store (the
        // quick grid). The Add-to-Playlist picker reads the react-query
        // ['userPlaylists'] cache instead, which that refetch never touches —
        // and the mobile QueryProvider wires no focus/online refetch, so the new
        // playlist would stay missing from the picker for the rest of the
        // session. Prepend it directly so it shows up immediately.
        queryClient.setQueryData<Playlist[]>(['userPlaylists'], (prev) => (prev ? [created, ...prev] : [created]));
        refetchOwn();
        router.push(`/(tabs)/discover/${created.uuid}`);
      } catch (err) {
        console.error('Failed to create playlist:', err);
        reportHandledError(err, { tags: { source: 'playlist', op: 'create' } });
        // Inline, not a toast: the sheet is still open, so a root toast would be
        // hidden behind it.
        setCreateError(t('bottomTabBar.createPlaylistFailed'));
      } finally {
        setCreating(false);
      }
    },
    [createBoard, createPlaylist, queryClient, showToast, t, refetchOwn],
  );

  const climbCountLabel = useCallback((count: number) => t('detail.climbCount', { count }), [t]);

  // Grade first, then who made it; widened, the board replaces the creator.
  const formatPlaylistGradeBand = usePlaylistGradeBand();
  // What a community card prints: the card and its shelf both read it, so the
  // shelf makes room for exactly the lines its cards draw.
  const communityCardText = useCallback(
    (playlist: DiscoverablePlaylist): PlaylistCardTextSource => {
      const muted = discoverMutedLine({
        // A grade cover prints the grades: the caption leaves them out.
        grade: captionGrade(
          formatPlaylistGradeBand(playlist.gradeSummary, playlist.boardType),
          playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary),
        ),
        byline: playlist.creatorName,
        boardLabel: widened ? widenedBoardLabel(playlist, activeBoard) : null,
        widened,
      });
      return { title: playlist.name, grade: muted.grade, detail: muted.detail };
    },
    [activeBoard, formatPlaylistGradeBand, widened],
  );
  const renderCommunityCard = useCallback(
    (playlist: DiscoverablePlaylist, size: PlaylistCardSize) => {
      const text = communityCardText(playlist);
      return (
        <DiscoverPlaylistCard
          uuid={playlist.uuid}
          name={text.title}
          size={size}
          color={playlist.color}
          icon={playlist.icon}
          mixKind={playlistMixKind(playlist)}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={goToPlaylist}
          {...discoverCardStamp(playlist, userId)}
          {...playlistCoverRenderProps(
            resolvePlaylistCoverRender(playlist.boardType, playlist.coverClimbs?.[0], coverBoard),
          )}
          {...playlistCoverGradeProps(
            playlist.boardType,
            playlist.gradeSummary,
            playlistCoverAngle(playlist.name, playlist.creatorId),
          )}
        />
      );
    },
    [communityCardText, coverBoard, goToPlaylist, userId],
  );
  const renderLargeCommunityCard = useCallback(
    ({ item }: ListRenderItemInfo<DiscoverablePlaylist>) => renderCommunityCard(item, 'large'),
    [renderCommunityCard],
  );
  const renderSmallCommunityCard = useCallback(
    ({ item }: ListRenderItemInfo<DiscoverablePlaylist>) => renderCommunityCard(item, 'small'),
    [renderCommunityCard],
  );

  // Boardsesh's lists: the shelf title names the maker, so the card says the
  // list's kind ("Hidden Gems") and the angle it was built at.
  // Widened, two lists of one kind for one layout at two sizes would read the
  // same, so those say their size after the board.
  const sizedMixes = useMemo(
    () =>
      widened
        ? mixesNeedingSize(
            moreCards.flatMap((card) => (card.kind === 'playlist' ? [card.playlist] : [])),
            (playlist) => widenedBoardLabel(playlist, activeBoard),
          )
        : NO_SIZED_MIXES,
    [widened, moreCards, activeBoard],
  );
  const boardseshMuted = useCallback(
    (playlist: DiscoverablePlaylist) => {
      const { title, angle } = generatedPlaylistDisplay(playlist.name);
      const boardLabel = widened ? widenedBoardLabel(playlist, activeBoard) : null;
      const sizeName = sizedMixes.has(playlist.uuid) ? mixSizeName(playlist) : null;
      // The grade cover prints the grades and, in its kicker, the angle: the caption repeats neither.
      const cover = playlistCoverGradeProps(
        playlist.boardType,
        playlist.gradeSummary,
        playlistCoverAngle(playlist.name, playlist.creatorId),
      );
      const muted = discoverMutedLine({
        grade: captionGrade(formatPlaylistGradeBand(playlist.gradeSummary, playlist.boardType), cover),
        byline: captionAngle(angleLabel(angle), cover),
        boardLabel: boardLabel && sizeName ? `${boardLabel} ${sizeName}` : (sizeName ?? boardLabel),
        widened,
      });
      return { title, muted };
    },
    [activeBoard, formatPlaylistGradeBand, sizedMixes, widened],
  );
  const pickedForYou = t('library.moreFromBoardsesh.forYou');
  const moreCardText = useCallback(
    (card: MoreCard): PlaylistCardTextSource => {
      if (card.kind === 'smart') {
        return { title: t(card.preset.titleI18nKey), detail: pickedForYou };
      }
      const { title, muted } = boardseshMuted(card.playlist);
      return { title, grade: muted.grade, detail: muted.detail };
    },
    [boardseshMuted, pickedForYou, t],
  );
  const renderMoreCard = useCallback(
    ({ item: card }: ListRenderItemInfo<MoreCard>) => {
      const text = moreCardText(card);
      if (card.kind === 'smart') {
        return (
          <DiscoverSmartPlaylistCard
            smartType={card.preset.type}
            name={text.title}
            size="large"
            color={card.preset.color}
            icon={card.preset.icon}
            mutedDetail={text.detail}
            onOpen={goToSmartPlaylist}
          />
        );
      }
      return (
        <DiscoverPlaylistCard
          uuid={card.playlist.uuid}
          name={text.title}
          size="large"
          color={card.playlist.color}
          icon={card.playlist.icon}
          mixKind={playlistMixKind(card.playlist)}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={goToPlaylist}
          {...discoverCardStamp(card.playlist, userId)}
          {...playlistCoverRenderProps(
            resolvePlaylistCoverRender(card.playlist.boardType, card.playlist.coverClimbs?.[0], coverBoard),
          )}
          {...playlistCoverGradeProps(
            card.playlist.boardType,
            card.playlist.gradeSummary,
            playlistCoverAngle(card.playlist.name, card.playlist.creatorId),
          )}
        />
      );
    },
    [moreCardText, coverBoard, goToPlaylist, goToSmartPlaylist, userId],
  );

  // New benchmarks: the card says the board and angle; the muted line, the grade
  // band and how many climbs it holds (at the default width, how many fit).
  const newBenchmarksCardText = useCallback(
    (playlist: DiscoverablePlaylist): PlaylistCardTextSource => ({
      title: newBenchmarksCardTitle(playlist.name),
      grade: captionGrade(
        formatPlaylistGradeBand(playlist.gradeSummary, playlist.boardType),
        playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary),
      ),
      detail: climbCountLabel(playlist.climbCount),
    }),
    [climbCountLabel, formatPlaylistGradeBand],
  );
  const renderNewBenchmarksCard = useCallback(
    ({ item: playlist }: ListRenderItemInfo<DiscoverablePlaylist>) => {
      const text = newBenchmarksCardText(playlist);
      return (
        <DiscoverPlaylistCard
          uuid={playlist.uuid}
          name={text.title}
          size="large"
          color={playlist.color}
          icon={playlist.icon}
          mixKind={playlistMixKind(playlist)}
          mutedGrade={text.grade}
          mutedDetail={text.detail}
          onOpen={goToPlaylist}
          {...discoverCardStamp(playlist, userId)}
          {...playlistCoverRenderProps(
            resolvePlaylistCoverRender(playlist.boardType, playlist.coverClimbs?.[0], coverBoard),
          )}
          {...playlistCoverGradeProps(
            playlist.boardType,
            playlist.gradeSummary,
            playlistCoverAngle(playlist.name, playlist.creatorId),
          )}
        />
      );
    },
    [newBenchmarksCardText, coverBoard, goToPlaylist, userId],
  );
  // See all opens the list for the climber's own board, in Discover's stack, the
  // way every Boardsesh list on the hub opens.
  const ownBoardNewBenchmarksUuid = ownBoardNewBenchmarks?.uuid ?? null;
  const openOwnBoardNewBenchmarks = useCallback(() => {
    if (ownBoardNewBenchmarksUuid) {
      goToPlaylist(ownBoardNewBenchmarksUuid);
    }
  }, [goToPlaylist, ownBoardNewBenchmarksUuid]);

  const openAllPlaylists = useCallback(() => router.push('/(tabs)/discover/all'), []);
  // The library's Saved view. The parameter name is shared with the library
  // screen's chips (`source=saved`).
  const openSavedPlaylists = useCallback(
    () => router.push({ pathname: '/(tabs)/discover/all', params: { source: 'saved' } }),
    [],
  );
  const openPopular = useCallback(
    () => router.push({ pathname: '/(tabs)/discover/community', params: { sort: 'popular' } }),
    [],
  );
  const openNew = useCallback(
    () => router.push({ pathname: '/(tabs)/discover/community', params: { sort: 'recent' } }),
    [],
  );
  const openFollowing = useCallback(
    () => router.push({ pathname: '/(tabs)/discover/community', params: { creator: 'following' } }),
    [],
  );
  const openDiscoverSettings = useCallback(() => router.push('/(tabs)/discover/settings/discover'), []);
  const openSearch = useCallback(() => router.push('/(tabs)/discover/search'), []);
  // Never flips anything: one private playlist opens it, where the climber picks
  // who sees it; several open their library to choose from.
  const handleMakePublic = useCallback(() => {
    if (privatePlaylists.length === 1) {
      goToPlaylist(privatePlaylists[0].uuid);
      return;
    }
    openAllPlaylists();
  }, [goToPlaylist, openAllPlaylists, privatePlaylists]);
  const ladderLayoutName = useCallback(
    (layoutId: number) => discoverLayoutLabel(activeBoard?.boardType ?? '', layoutId),
    [activeBoard?.boardType],
  );

  const userReadRefresh = useUserReadRefresh('playlists');
  const previousUserReadRefresh = useRef(userReadRefresh);
  useEffect(() => {
    if (previousUserReadRefresh.current === userReadRefresh) {
      return;
    }
    previousUserReadRefresh.current = userReadRefresh;
    refetchOwn();
    refetchSaved();
    if (ladderNeeded) {
      refetchOwnedOnScope();
    }
  }, [userReadRefresh, refetchOwn, refetchSaved, ladderNeeded, refetchOwnedOnScope]);

  // Refresh owned + saved when returning to the tab (e.g. after editing,
  // deleting, or saving from a detail screen). Skip the first focus so we don't
  // double-fetch what the hooks already load on mount. The ref is instance-local
  // — React recreates it (back to false) on any remount, so a fresh mount
  // correctly skips its own first focus; it deliberately isn't reset within a
  // mount (every later focus should refetch).
  const hasFocusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedRef.current) {
        hasFocusedRef.current = true;
        return;
      }
      if (showGrid) {
        refetchOwn();
        refetchSaved();
      }
      // A playlist made public on its own screen leaves the private count.
      if (ladderNeeded) {
        refetchOwnedOnScope();
      }
    }, [showGrid, refetchOwn, refetchSaved, ladderNeeded, refetchOwnedOnScope]),
  );

  const showSignInPrompt = !isAuthenticated && !authLoading;

  const communityError =
    (showPopular && popular.hasError) ||
    (showNew && fresh.hasError) ||
    (showFollowing && following.hasError) ||
    (madeWanted && madeByBoardsesh.hasError) ||
    (newBenchmarksWanted && newBenchmarks.hasError);
  const gridError = showGrid && (ownError || savedError);
  const hasAnyDiscoverContent =
    gridTiles.length > 0 ||
    (showGrid && savedOtherBoards > 0) ||
    hero !== null ||
    moreCards.length > 0 ||
    newBenchmarkItems.length > 0 ||
    followingItems.length > 0 ||
    popularItems.length > 0 ||
    setters.length > 0 ||
    newItems.length > 0 ||
    ladder !== null;
  const anyShelfLoading =
    ownLoading ||
    (showGrid && savedLoading) ||
    smartCountsLoading ||
    settersLoading ||
    (showPopular && (popular.isLoading || !communityReady)) ||
    (showNew && (fresh.isLoading || !communityReady)) ||
    (showFollowing && isAuthenticated && following.isLoading) ||
    (madeWanted && (madeByBoardsesh.isLoading || !communityReady)) ||
    (newBenchmarksWanted && (newBenchmarks.isLoading || !communityReady)) ||
    profileLoading;

  // The first-page fetch of a section failed and the hub is empty — show a retry
  // rather than the "no playlists yet" empty state, which would mislead a user
  // who actually has playlists into thinking they have none.
  const showLoadError =
    (gridError || smartCountsError || communityError || settersError) &&
    !hasAnyDiscoverContent &&
    !ownLoading &&
    !settersLoading;

  // Network-only sections under `networkMode: 'offlineFirst'`
  // an offline fetch pauses rather than failing — so `showLoadError` never fires
  // and the hub renders "No playlists yet" to someone who has plenty.
  const { effectiveOffline, reason: connectivityReason } = useConnectivity();
  const showOfflineState = effectiveOffline && !hasAnyDiscoverContent && !showSignInPrompt && !showLoadError;
  // The placard hard-coded "offline" here, so a Boardsesh outage told a climber
  // with full bars that they had no signal. One shared ladder does the mapping,
  // so this hub can never drift from the placards every other surface renders.
  const offlineStateReason = offlineReasonFor(connectivityReason);

  const refetchPopular = popular.refetch;
  const refetchNew = fresh.refetch;
  const refetchFollowing = following.refetch;
  const refetchMadeByBoardsesh = madeByBoardsesh.refetch;
  const refetchNewBenchmarks = newBenchmarks.refetch;
  const handleRetryLoad = useCallback(() => {
    if (ownError) {
      refetchOwn();
    }
    if (savedError) {
      refetchSaved();
    }
    if (smartCountsError) {
      void refetchSmartCounts();
    }
    if (popular.hasError) {
      refetchPopular();
    }
    if (fresh.hasError) {
      refetchNew();
    }
    if (following.hasError) {
      refetchFollowing();
    }
    if (madeByBoardsesh.hasError) {
      refetchMadeByBoardsesh();
    }
    if (newBenchmarks.hasError) {
      refetchNewBenchmarks();
    }
    if (settersError) {
      void refetchSetters();
    }
  }, [
    ownError,
    savedError,
    smartCountsError,
    popular.hasError,
    fresh.hasError,
    following.hasError,
    madeByBoardsesh.hasError,
    newBenchmarks.hasError,
    settersError,
    refetchOwn,
    refetchSaved,
    refetchSmartCounts,
    refetchPopular,
    refetchNew,
    refetchFollowing,
    refetchMadeByBoardsesh,
    refetchNewBenchmarks,
    refetchSetters,
  ]);

  // Pull to refresh (HIG Refresh content controls): every visible section. The
  // playlist hooks report progress through their loading flags, the React Query
  // sources through their promises; the spinner waits for both.
  const handlePullRefresh = useCallback(() => {
    if (showGrid) {
      refetchOwn();
      refetchSaved();
    }
    if (showPopular) {
      refetchPopular();
    }
    if (showNew) {
      refetchNew();
    }
    if (showFollowing && isAuthenticated) {
      refetchFollowing();
    }
    if (madeWanted) {
      refetchMadeByBoardsesh();
    }
    if (newBenchmarksWanted) {
      refetchNewBenchmarks();
    }
    if (ladderNeeded) {
      refetchOwnedOnScope();
    }
    return Promise.all([
      smartCountsWanted ? refetchSmartCounts() : undefined,
      settersEnabled ? refetchSetters() : undefined,
    ]);
  }, [
    showGrid,
    showPopular,
    showNew,
    showFollowing,
    madeWanted,
    newBenchmarksWanted,
    ladderNeeded,
    isAuthenticated,
    smartCountsWanted,
    settersEnabled,
    refetchOwn,
    refetchSaved,
    refetchPopular,
    refetchNew,
    refetchFollowing,
    refetchMadeByBoardsesh,
    refetchNewBenchmarks,
    refetchOwnedOnScope,
    refetchSmartCounts,
    refetchSetters,
  ]);
  const pullRefresh = usePullRefresh(
    handlePullRefresh,
    ownPlaylistsLoading ||
      savedLoading ||
      popular.isLoading ||
      fresh.isLoading ||
      following.isLoading ||
      madeByBoardsesh.isLoading ||
      newBenchmarks.isLoading,
  );

  const resolveEmptyState = () => {
    if (showLoadError) {
      return 'error' as const;
    }
    if (showOfflineState) {
      return 'offline' as const;
    }
    if (isAuthenticated && !anyShelfLoading && !hasAnyDiscoverContent) {
      return 'empty' as const;
    }
    if ((authLoading || tokenLoading) && !hasAnyDiscoverContent) {
      return 'loading' as const;
    }
    return 'none' as const;
  };
  const emptyState = resolveEmptyState();

  // The capsule already names the layout, so the default width says only what
  // the shelf is; a widened scope says how wide.
  const resolvePopularTitle = () => {
    if (scopeWidth === 'layout') {
      return t('library.sections.popular');
    }
    if (shelfScopeName) {
      return t('library.sections.popularOn', {
        board: shelfScopeName,
      });
    }
    return t('library.sections.popularEverywhere');
  };
  const popularTitle = resolvePopularTitle();
  const resolveNewTitle = () => {
    if (scopeWidth === 'layout') {
      return t('library.sections.new');
    }
    if (shelfScopeName) {
      return t('library.sections.newOn', {
        board: shelfScopeName,
      });
    }
    return t('library.sections.newEverywhere');
  };
  const newTitle = resolveNewTitle();
  // The capsule already names the layout, so the default width keeps the plain
  // title; a widened scope says how wide, like the community shelves.
  const resolveMoreTitle = () => {
    if (scopeWidth === 'layout') {
      return t('library.sections.moreFromBoardsesh');
    }
    if (shelfScopeName) {
      return t('library.sections.moreFromBoardseshFor', {
        board: shelfScopeName,
      });
    }
    return t('library.sections.moreFromBoardseshEverywhere');
  };
  const moreTitle = resolveMoreTitle();

  // The board's own word ("New Verified climbs" on Kilter), and how wide, like More from Boardsesh.
  const verifiedTerm = newBenchmarksTerm(scopeBoardType) === 'verified';
  const resolveNewBenchmarksTitle = () => {
    if (scopeWidth === 'layout') {
      if (verifiedTerm) {
        return t('library.sections.newVerified');
      }
      return t('library.sections.newBenchmarks');
    }
    if (shelfScopeName) {
      if (verifiedTerm) {
        return t('library.sections.newVerifiedOn', {
          board: shelfScopeName,
        });
      }
      return t('library.sections.newBenchmarksOn', {
        board: shelfScopeName,
      });
    }
    return t('library.sections.newBenchmarksEverywhere');
  };
  const newBenchmarksTitle = resolveNewBenchmarksTitle();

  // The pick's art: its first three climbs, each on the climber's own board when
  // it fits, else on its own.
  const heroCovers = useMemo<PlaylistCoverRender[]>(
    () =>
      (hero?.coverClimbs ?? []).slice(0, 3).flatMap((climb) => {
        const render = hero ? resolvePlaylistCoverRender(hero.boardType, climb, coverBoard) : null;
        return render ? [render] : [];
      }),
    [hero, coverBoard],
  );
  const heroDisplay = useMemo(() => (hero ? boardseshMuted(hero) : null), [hero, boardseshMuted]);

  // The ladder takes the place of the first visible community shelf's tail: the
  // shelf keeps the few playlists it has, and the second community shelf (the
  // same few, newest first) stays out of the way.
  const resolveLadderSlot = (): DiscoverSectionId | null => {
    if (ladder) {
      if (showPopular) {
        return 'popular' as const;
      }
      if (showNew) {
        return 'new' as const;
      }
      return null;
    }
    return null;
  };
  const ladderSlot: DiscoverSectionId | null = resolveLadderSlot();
  const ladderNode =
    ladder && activeBoard ? (
      <DiscoverScopeLadder
        ladder={ladder}
        brandLabel={discoverBrandLabel(activeBoard.boardType)}
        boardTypeIsMoonBoard={activeBoard.boardType === 'moonboard'}
        layoutName={ladderLayoutName}
        onWiden={setWidth}
        onMakePublic={handleMakePublic}
      />
    ) : null;

  const communityShelf = (
    title: string,
    shelf: typeof popular,
    items: DiscoverablePlaylist[],
    onSeeAll: () => void,
    cardSize: PlaylistCardSize,
  ): ReactNode =>
    shelf.isLoading || items.length > 0 ? (
      <PlaylistShelf
        title={title}
        actionLabel={items.length > 0 ? t('library.allPlaylists.seeAll') : undefined}
        onActionPress={items.length > 0 ? onSeeAll : undefined}
        loading={shelf.isLoading && items.length === 0}
        isLoadingMore={shelf.isLoadingMore}
        hasMore={shelf.hasMore}
        onEndReached={shelf.loadMore}
        items={items}
        renderItem={cardSize === 'large' ? renderLargeCommunityCard : renderSmallCommunityCard}
        keyExtractor={playlistKey}
        cardText={communityCardText}
        cardSize={cardSize}
      />
    ) : null;

  const gridTileNodes = useMemo<DiscoverQuickGridTile[]>(
    () =>
      gridTiles.map((tile) => {
        const key = quickGridTileKey(tile);
        if (tile.kind === 'smart') {
          const preset = SMART_BY_TYPE.get(tile.smart.type);
          return {
            key,
            element: (
              <DiscoverSmartQuickTile
                smartType={tile.smart.type}
                title={preset ? t(preset.titleI18nKey) : tile.smart.type}
                color={preset?.color}
                icon={preset?.icon}
                onOpen={goToSmartPlaylist}
              />
            ),
          };
        }
        const { playlist } = tile;
        return {
          key,
          element: (
            <DiscoverPlaylistQuickTile
              uuid={playlist.uuid}
              title={playlist.name}
              color={playlist.color}
              icon={playlist.icon}
              onOpen={goToPlaylist}
              {...playlistCoverRenderProps(
                resolvePlaylistCoverRender(playlist.boardType, playlist.coverClimbs?.[0], coverBoard),
              )}
              {...playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary)}
            />
          ),
        };
      }),
    [gridTiles, coverBoard, goToPlaylist, goToSmartPlaylist, t],
  );

  const sectionNodes: Record<DiscoverSectionId, () => ReactNode> = {
    yourPlaylists: () =>
      isAuthenticated && (gridTiles.length > 0 || savedOtherBoards > 0) ? (
        <DiscoverQuickGrid
          tiles={gridTileNodes}
          footer={
            // One link to the library. When the only lists the grid left out are
            // saved on other boards, it opens on the saved ones.
            savedOtherBoards > 0 || hasMoreOwnPlaylists ? (
              <DiscoverQuickGridLink
                label={t('library.quickGrid.seeAll')}
                onPress={hasMoreOwnPlaylists ? openAllPlaylists : openSavedPlaylists}
              />
            ) : null
          }
        />
      ) : null,
    pick: () =>
      hero && heroDisplay ? (
        <DiscoverHeroSection
          playlist={hero}
          title={heroDisplay.title}
          muted={heroDisplay.muted}
          covers={heroCovers}
          onOpen={goToPlaylist}
          {...discoverCardStamp(hero, userId)}
        />
      ) : null,
    moreFromBoardsesh: () =>
      madeByBoardsesh.isLoading || moreCards.length > 0 ? (
        <PlaylistShelf
          title={moreTitle}
          loading={madeByBoardsesh.isLoading && moreCards.length === 0}
          isLoadingMore={madeByBoardsesh.isLoadingMore}
          hasMore={madeByBoardsesh.hasMore}
          onEndReached={madeByBoardsesh.loadMore}
          items={moreCards}
          renderItem={renderMoreCard}
          keyExtractor={moreCardKey}
          cardText={moreCardText}
          cardSize="large"
        />
      ) : null,
    newBenchmarks: () =>
      newBenchmarksWanted && (newBenchmarks.isLoading || newBenchmarkItems.length > 0) ? (
        <PlaylistShelf
          title={newBenchmarksTitle}
          actionLabel={ownBoardNewBenchmarksUuid ? t('library.allPlaylists.seeAll') : undefined}
          onActionPress={ownBoardNewBenchmarksUuid ? openOwnBoardNewBenchmarks : undefined}
          loading={newBenchmarks.isLoading && newBenchmarkItems.length === 0}
          isLoadingMore={newBenchmarks.isLoadingMore}
          hasMore={newBenchmarks.hasMore}
          onEndReached={newBenchmarks.loadMore}
          items={newBenchmarkItems}
          renderItem={renderNewBenchmarksCard}
          keyExtractor={playlistKey}
          cardText={newBenchmarksCardText}
          cardSize="large"
        />
      ) : null,
    popular: () => (
      <>
        {communityShelf(popularTitle, popular, popularItems, openPopular, 'large')}
        {ladderSlot === 'popular' ? ladderNode : null}
      </>
    ),
    setters: () =>
      activeBoard && (settersLoading || setters.length > 0) ? (
        <DiscoverSetterShelf
          title={
            scopeWidth === 'layout'
              ? t('library.sections.setters')
              : t('library.sections.settersOn', {
                  board: discoverLayoutLabel(activeBoard.boardType, activeBoard.layoutId, activeBoard.name),
                })
          }
          setters={setters}
          loading={settersLoading}
          countLabel={climbCountLabel}
          avatars={setterAvatars.data}
          onOpen={goToSetterPlaylist}
        />
      ) : null,
    new: () =>
      ladderSlot === 'popular' ? null : (
        <>
          {communityShelf(newTitle, fresh, newItems, openNew, 'small')}
          {ladderSlot === 'new' ? ladderNode : null}
        </>
      ),
    following: () =>
      isAuthenticated
        ? communityShelf(t('library.sections.following'), following, followingItems, openFollowing, 'small')
        : null,
  };

  return (
    <DiscoverLibraryView
      nativeRootHeader={nativeRootHeader}
      chromeHeight={chromeHeight}
      bottomInset={bottomChrome.scrollBottomPadding}
      scrollEdge={scrollEdge.list}
      onScroll={handleScroll}
      refreshing={pullRefresh.refreshing}
      onRefresh={pullRefresh.onRefresh}
      showSignInPrompt={showSignInPrompt}
      onSignIn={() => router.push('/auth/login')}
      emptyState={emptyState}
      offlineReason={offlineStateReason}
      effectiveOffline={effectiveOffline}
      onRetry={handleRetryLoad}
      onCreate={handleCreatePress}
      controlRow={<DiscoverScopeCapsule board={activeBoard} width={scopeWidth} widths={widths} onChange={setWidth} />}
      sections={sectionLayout.order
        .filter((sectionId) => sectionLayout.visible[sectionId])
        .map((sectionId) => (
          <View key={sectionId}>{sectionNodes[sectionId]()}</View>
        ))}
      footer={
        emptyState === 'none' || emptyState === 'empty' ? (
          <DiscoverCustomizeButton title={t('library.customizeDiscover')} onPress={openDiscoverSettings} />
        ) : null
      }
      chrome={
        <DiscoverTopChrome
          canCreate={isAuthenticated}
          onCreate={handleCreatePress}
          onOpenBoardSwitcher={() => router.push({ pathname: '/boards', params: { returnTo: '/(tabs)/discover' } })}
          onHeightChange={setChromeHeight}
          scrollEdge={scrollEdge.backdrop}
          onSearch={openSearch}
        />
      }
      createAction={
        isMaterial && isAuthenticated ? (
          <TabBarHideFollower>
            <FAB
              icon={iconMap.plus.android}
              onPress={handleCreatePress}
              accessibilityLabel={t('library.createFab.ariaLabel')}
              // Solid brand fill (the app's filled-button colour), not Paper's default
              // `primaryContainer` tonal variant — that muted tone reads as washed-out /
              // semi-transparent over the dark feed.
              color={brandColors.onPrimary as string}
              mode="elevated"
              style={[styles.createFab, { bottom: createFabBottom, backgroundColor: brandColors.primaryFill }]}
            />
          </TabBarHideFollower>
        ) : null
      }
      overlays={
        <PlaylistFormSheet
          mode="create"
          visible={createVisible}
          createBoard={createBoard}
          submitting={creating}
          submitError={createError}
          onSubmit={handleCreateSubmit}
          onClose={() => {
            setCreateVisible(false);
            setCreateError(null);
          }}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  createFab: { position: 'absolute', right: spacing[4] },
  // The last shelf ends with its 28pt gap; the button sits centred under it.
});
