import { getBoardCapabilities } from '@boardsesh/board-config';
import type { DiscoverablePlaylist, Playlist, SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import {
  buildCommunityPlaylistsInput,
  DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
  type CommunityPlaylistsInput,
  useCommunityPlaylists,
  usePlaylistMutations,
  usePlaylistScopeCounts,
  useSmartPlaylistCounts,
  useUserPlaylists,
  type CommunityPlaylistFilters,
} from '@boardsesh/playlists-react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ListRenderItemInfo } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { FAB } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DiscoverTopChrome } from '../../../src/components/chrome';
import { iconMap } from '../../../src/components/icon-map';
import { TabBarHideFollower } from '../../../src/components/navigation/TabBarHideFollower';
import { PlaylistFormSheet, type PlaylistFormValues } from '../../../src/components/playlist';
import {
  DiscoverLibraryView,
  DiscoverSavedGrid,
  discoverGridItemStyle,
} from '../../../src/components/playlist/DiscoverLibraryView';
import {
  DiscoverPlaylistCard,
  DiscoverSetterPlaylistCard,
  DiscoverSmartPlaylistCard,
} from '../../../src/components/playlist/DiscoverPlaylistCard';
import { DiscoverScopeCapsule } from '../../../src/components/playlist/DiscoverScopeCapsule';
import { DiscoverScopeLadder } from '../../../src/components/playlist/DiscoverScopeLadder';
import { PlaylistShelf } from '../../../src/components/playlist/PlaylistShelf';
import { TextAction } from '../../../src/components/TextAction';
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
import { buildDiscoverLadder, isDiscoverLadderNeeded } from '../../../src/lib/discover/discover-ladder';
import {
  discoverBrandLabel,
  discoverLayoutLabel,
  offScopeBoardLabel,
  useDiscoverScope,
  type DiscoverScope,
} from '../../../src/lib/discover/discover-scope';
import { useDiscoverSectionLayout, type DiscoverSectionId } from '../../../src/lib/discover/discover-sections';
import { reportHandledError } from '../../../src/lib/error-reporting';
import { useProfile, useSetterStats } from '../../../src/lib/graphql/hooks';
import { useActiveBoard } from '../../../src/lib/graphql/use-active-board';
import { useAuthToken } from '../../../src/lib/graphql/use-auth-token';
import { SMART_PLAYLISTS, smartPlaylistHref, type SmartPlaylistPresentation } from '../../../src/lib/smart-playlists';
import { useAuth } from '../../../src/providers/auth-provider';
import { useTheme } from '../../../src/providers/theme-provider';
import { useToast } from '../../../src/providers/toast-provider';
import { spacing } from '../../../src/theme/tokens';
import { selectByVariant } from '../../../src/theme/variants';

const FOR_YOU_SMART_PLAYLIST_TYPES: SmartPlaylistType[] = [
  'CREATED_CLIMBS',
  'LIKED_CLIMBS',
  'FIVE_STARS',
  'PROJECTS',
  'MOST_REPEATED',
  'RECOMMENDED_CROWD_FAVORITES',
  'RECOMMENDED_HIDDEN_GEMS',
  'RECOMMENDED_AT_LEVEL',
  'RECOMMENDED_FRESH',
];

/** The Saved grid holds at most this many cards: smart lists first, then saved playlists. */
const SAVED_GRID_LIMIT = 8;
/** How many setters the ladder's "Setters on {layout}" shelf shows. */
const LADDER_SETTER_LIMIT = 12;
const SHELF_PAGE_SIZE = 10;
/**
 * The ladder's "You have N private playlists here" reads the climber's owned
 * playlists on this scope in one request: the server's page cap. The My
 * playlists shelf pages 20 at a time, so its rows would undercount.
 */
const OWNED_COUNT_PAGE_SIZE = 500;

const POPULAR_FILTERS: CommunityPlaylistFilters = { ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS, sort: 'popular' };
const NEW_FILTERS: CommunityPlaylistFilters = { ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS, sort: 'recent' };
const FOLLOWING_FILTERS: CommunityPlaylistFilters = {
  ...DEFAULT_COMMUNITY_PLAYLIST_FILTERS,
  sort: 'recent',
  creator: 'following',
};

type ForYouCard =
  | { kind: 'smart'; preset: SmartPlaylistPresentation; count: number }
  | { kind: 'setter'; username: string; count: number };

type SetterCard = { username: string; count: number };

function forYouCardKey(card: ForYouCard): string {
  return card.kind === 'smart' ? `smart:${card.preset.type}` : `setter:${card.username}`;
}

function setterCardKey(card: SetterCard): string {
  return card.username;
}

function noMoreCards() {}

const PINNED_SMART_PLAYLISTS_STORAGE_PREFIX = 'boardsesh_pinned_smart_playlists_v1';

function isForYouSmartPlaylistType(value: unknown): value is SmartPlaylistType {
  return typeof value === 'string' && FOR_YOU_SMART_PLAYLIST_TYPES.includes(value as SmartPlaylistType);
}

function parsePinnedSmartPlaylistTypes(raw: string | null): SmartPlaylistType[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<SmartPlaylistType>();
    const pinnedTypes: SmartPlaylistType[] = [];
    for (const maybeType of parsed) {
      if (!isForYouSmartPlaylistType(maybeType) || seen.has(maybeType)) continue;
      seen.add(maybeType);
      pinnedTypes.push(maybeType);
    }
    return pinnedTypes;
  } catch {
    return [];
  }
}

function pinnedSmartPlaylistsStorageKey(userId: string): string {
  return `${PINNED_SMART_PLAYLISTS_STORAGE_PREFIX}_${userId}`;
}

function playlistKey(playlist: { uuid: string }): string {
  return playlist.uuid;
}

/**
 * The playlists Boardsesh builds for a board (the nightly cohort lists), on the
 * same width as the community shelves. Most saved first, like the web
 * directory's "Rebuilt every night" row. No size band: these are never scratch
 * lists or exports.
 */
function madeByBoardseshInput(boardType: string | undefined, layoutId: number | undefined): CommunityPlaylistsInput {
  return {
    generatedRecommendation: true,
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
  if (scope.width === 'all' || !scope.boardType) return null;
  if (scope.width === 'brand') return discoverBrandLabel(scope.boardType);
  return discoverLayoutLabel(scope.boardType, scope.layoutId ?? 0, boardName);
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
  const shelfScopeName = scopeName(scope, activeBoard?.name);

  // Which shelves show, in the climber's order (Settings › Discover). A hidden
  // shelf never starts its query.
  const sectionLayout = useDiscoverSectionLayout();
  const shows = useCallback((sectionId: DiscoverSectionId) => sectionLayout.visible[sectionId], [sectionLayout]);
  const showSaved = shows('saved');
  const showMine = shows('mine');
  const showForYou = shows('forYou');
  const showMadeByBoardsesh = shows('madeByBoardsesh');
  const showFollowing = shows('following');
  const showPopular = shows('popular');
  const showNew = shows('new');

  // Held back until the stored active board has been read, so a cold start
  // doesn't fetch every board's playlists and throw the page away when the
  // board arrives.
  const boardSettled = hasBeenFocused && !activeBoardLoading;
  // The community shelves leave the viewer's own playlists out on the server,
  // so they wait until the viewer is known (or the profile read gave up).
  const viewerSettled = !authLoading && (!isAuthenticated || !profileLoading);
  const communityReady = boardSettled && viewerSettled;

  const followedSettersEnabled = showForYou && hasBeenFocused && isAuthenticated && !!userId && !!activeBoard;
  const followedSettersInput = useMemo(
    () => ({
      boardName: activeBoard?.boardType ?? '',
      layoutId: activeBoard?.layoutId ?? 0,
      sizeId: activeBoard?.sizeId ?? 0,
      setIds: activeBoard?.setIds ?? '',
      angle: activeBoard?.angle ?? 0,
      onlyFollowedAuthors: true,
      // A row opens the setter's page, which lists every angle on an angle-bound
      // board (`setterPlaylistInput`, #5642), so the count beside it has to as well.
      ...(activeBoard && getBoardCapabilities(activeBoard.boardType).angleBoundClimbs ? { crossAngleStats: true } : {}),
    }),
    [activeBoard],
  );
  const followedSetters = useSetterStats(followedSettersInput, followedSettersEnabled);
  const followedSettersLoading = followedSettersEnabled && followedSetters.isLoading;
  const followedSettersError = followedSettersEnabled && followedSetters.isError;
  const refetchFollowedSetters = followedSetters.refetch;

  // Measured top-chrome height so the scroll content clears the floating islands
  // (seeded to the safe-area top + a row, like the Climbs list).
  const [chromeHeight, setChromeHeight] = useState(() => (nativeRootHeader ? 0 : insets.top + 56));
  // Tells the Material app bar when the shelves have scrolled under it. `list`
  // stays undefined, and the ScrollView listener-free, until a bar attaches.
  const scrollEdge = useScrollEdgeBackdrop();
  // The Android nav bar hides as the page scrolls down (`useHideOnScroll`).
  const handleScroll = useHideOnScroll(scrollEdge.list?.listProps.onScroll);

  // Smart-list counts feed For you and the smart lists pinned into Saved.
  const smartCountsWanted = showForYou || showSaved;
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
  const smartCountsLoading = smartCountsWanted && smartCountsQueryLoading;
  const smartCountsError = smartCountsWanted && smartCountsQueryError;

  // Saved: what the climber saved on this scope, their own pinned playlists
  // included, plus how many more they saved on other boards.
  const {
    playlists: savedPlaylists,
    otherBoardsCount: savedOtherBoardsCount,
    isLoading: savedLoading,
    hasError: savedError,
    refetch: refetchSaved,
  } = useUserPlaylists({
    token: showSaved && boardSettled ? effectiveToken : null,
    source: 'SAVED',
    countOtherBoards: true,
    boardType: scopeBoardType,
    layoutId: scopeLayoutId,
    pageSize: SAVED_GRID_LIMIT,
  });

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
    enabled: showPopular && communityReady,
  });
  const fresh = useCommunityPlaylists({
    input: newInput,
    pageSize: SHELF_PAGE_SIZE,
    enabled: showNew && communityReady,
  });
  const following = useCommunityPlaylists({
    input: followingInput,
    pageSize: SHELF_PAGE_SIZE,
    enabled: showFollowing && communityReady && isAuthenticated,
  });
  const popularItems = useMemo(() => withoutOwn(popular.playlists, userId), [popular.playlists, userId]);
  const newItems = useMemo(() => withoutOwn(fresh.playlists, userId), [fresh.playlists, userId]);
  const followingItems = following.playlists;

  // Made by Boardsesh: the lists Boardsesh rebuilds every night, on this width.
  const madeInput = useMemo(() => madeByBoardseshInput(scopeBoardType, scopeLayoutId), [scopeBoardType, scopeLayoutId]);
  const madeByBoardsesh = useCommunityPlaylists({
    input: madeInput,
    pageSize: SHELF_PAGE_SIZE,
    enabled: showMadeByBoardsesh && communityReady,
  });
  const madeItems = madeByBoardsesh.playlists;

  // The empty-state ladder reads the first visible community shelf's total. A
  // shelf still loading (or failed) says nothing yet.
  const ladderShelf = showPopular ? popular : showNew ? fresh : null;
  const ladderShelfCount =
    ladderShelf && communityReady && !ladderShelf.isLoading && !ladderShelf.hasError ? ladderShelf.totalCount : null;
  const ladderNeeded = !!activeBoard && isDiscoverLadderNeeded(scopeWidth, ladderShelfCount);
  const { data: scopeCounts } = usePlaylistScopeCounts({
    boardType: activeBoard?.boardType,
    layoutId: activeBoard?.layoutId,
    enabled: ladderNeeded,
  });

  // Owned playlists for My playlists.
  const ownedWanted = showMine;
  const {
    playlists: userPlaylists,
    isLoading: userPlaylistsLoading,
    isLoadingMore: userLoadingMore,
    hasMore: userHasMore,
    hasLoadMoreError: userLoadMoreError,
    retryLoadMore: retryLoadMoreUser,
    hasError: userError,
    loadMore: loadMoreUser,
    refetch: refetchUser,
  } = useUserPlaylists({
    token: ownedWanted && boardSettled ? effectiveToken : null,
    boardType: scopeBoardType,
    layoutId: scopeLayoutId,
    pageSize: 20,
  });
  // The hook reports "not loading" while it has no token, so the wait for the
  // active board has to count as loading here or the shelf would flash empty.
  const userLoading = userPlaylistsLoading || (isAuthenticated && activeBoardLoading);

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
        hasBoard: !!activeBoard,
        boardType: activeBoard?.boardType,
      }),
    [scopeWidth, activeBoard, ladderShelfCount, scopeCounts, isAuthenticated, privatePlaylists.length],
  );

  // "Setters on {layout}": the ladder's last rung, never empty on a board with climbs.
  const laddersSettersEnabled = hasBeenFocused && !!ladder?.showSetters && !!activeBoard;
  const ladderSettersInput = useMemo(
    () => ({
      boardName: activeBoard?.boardType ?? '',
      layoutId: activeBoard?.layoutId ?? 0,
      sizeId: activeBoard?.sizeId ?? 0,
      setIds: activeBoard?.setIds ?? '',
      angle: activeBoard?.angle ?? 0,
      ...(activeBoard && getBoardCapabilities(activeBoard.boardType).angleBoundClimbs ? { crossAngleStats: true } : {}),
    }),
    [activeBoard],
  );
  const ladderSetters = useSetterStats(ladderSettersInput, laddersSettersEnabled);
  const ladderSetterCards = useMemo<SetterCard[]>(
    () =>
      (laddersSettersEnabled ? (ladderSetters.data ?? []) : [])
        .filter((setter) => setter.climbCount > 0)
        .slice(0, LADDER_SETTER_LIMIT)
        .map((setter) => ({ username: setter.setterUsername, count: setter.climbCount })),
    [ladderSetters.data, laddersSettersEnabled],
  );

  const smartCountsByType = useMemo(
    () => new Map((smartCounts ?? []).map((smartCount) => [smartCount.type, smartCount.count])),
    [smartCounts],
  );

  const [pinnedSmartPlaylistTypes, setPinnedSmartPlaylistTypes] = useState<SmartPlaylistType[]>([]);
  const [smartPinsHydrated, setSmartPinsHydrated] = useState(false);
  const pinnedSmartPlaylistTypesRef = useRef<SmartPlaylistType[]>([]);
  const smartPinsTouchedRef = useRef(false);

  useEffect(() => {
    smartPinsTouchedRef.current = false;
    setSmartPinsHydrated(false);
    if (!userId) {
      pinnedSmartPlaylistTypesRef.current = [];
      setPinnedSmartPlaylistTypes([]);
      setSmartPinsHydrated(true);
      return;
    }

    let cancelled = false;
    AsyncStorage.getItem(pinnedSmartPlaylistsStorageKey(userId))
      .then((raw) => {
        if (cancelled || smartPinsTouchedRef.current) return;
        const loadedPinnedTypes = parsePinnedSmartPlaylistTypes(raw);
        pinnedSmartPlaylistTypesRef.current = loadedPinnedTypes;
        setPinnedSmartPlaylistTypes(loadedPinnedTypes);
        setSmartPinsHydrated(true);
      })
      .catch(() => {
        if (cancelled || smartPinsTouchedRef.current) return;
        pinnedSmartPlaylistTypesRef.current = [];
        setPinnedSmartPlaylistTypes([]);
        setSmartPinsHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persistPinnedSmartPlaylistTypes = useCallback(
    (nextPinnedTypes: SmartPlaylistType[]) => {
      if (!userId) return;
      void AsyncStorage.setItem(pinnedSmartPlaylistsStorageKey(userId), JSON.stringify(nextPinnedTypes)).catch(() => {
        // Non-critical preference write; keep the in-memory pin state usable.
      });
    },
    [userId],
  );

  const handleToggleSmartPin = useCallback(
    (smartPlaylistType: SmartPlaylistType) => {
      if (!smartPinsHydrated) return;
      smartPinsTouchedRef.current = true;
      const previousPinnedTypes = pinnedSmartPlaylistTypesRef.current;
      const nextPinnedTypes = previousPinnedTypes.includes(smartPlaylistType)
        ? previousPinnedTypes.filter((pinnedType) => pinnedType !== smartPlaylistType)
        : [smartPlaylistType, ...previousPinnedTypes.filter((pinnedType) => pinnedType !== smartPlaylistType)];
      pinnedSmartPlaylistTypesRef.current = nextPinnedTypes;
      setPinnedSmartPlaylistTypes(nextPinnedTypes);
      persistPinnedSmartPlaylistTypes(nextPinnedTypes);
    },
    [persistPinnedSmartPlaylistTypes, smartPinsHydrated],
  );

  const forYouSmartCards = useMemo(() => {
    if (!userId || smartCounts == null || !showForYou) return [];
    return FOR_YOU_SMART_PLAYLIST_TYPES.map((smartPlaylistType) => {
      // A smart list shown in Saved stays out of For you, unless Saved is hidden.
      if (showSaved && pinnedSmartPlaylistTypes.includes(smartPlaylistType)) return null;
      const preset = SMART_PLAYLISTS.find((smartPlaylist) => smartPlaylist.type === smartPlaylistType);
      if (!preset) return null;
      return { preset, count: smartCountsByType.get(smartPlaylistType) ?? 0 };
    }).filter((entry): entry is { preset: (typeof SMART_PLAYLISTS)[number]; count: number } => entry !== null);
  }, [pinnedSmartPlaylistTypes, smartCounts, smartCountsByType, userId, showForYou, showSaved]);

  const forYouCards = useMemo<ForYouCard[]>(
    () => [
      ...forYouSmartCards.map((card) => ({ kind: 'smart' as const, ...card })),
      ...(followedSettersEnabled ? (followedSetters.data ?? []) : [])
        .filter((setter) => setter.climbCount > 0)
        .map((setter) => ({ kind: 'setter' as const, username: setter.setterUsername, count: setter.climbCount })),
    ],
    [forYouSmartCards, followedSetters.data, followedSettersEnabled],
  );

  const pinnedSmartPlaylistTypeSet = useMemo(() => new Set(pinnedSmartPlaylistTypes), [pinnedSmartPlaylistTypes]);

  const pinnedSmartCards = useMemo(() => {
    if (!userId || smartCounts == null || !showSaved) return [];
    return pinnedSmartPlaylistTypes
      .map((smartPlaylistType) => {
        const preset = SMART_PLAYLISTS.find((smartPlaylist) => smartPlaylist.type === smartPlaylistType);
        if (!preset) return null;
        return { preset, count: smartCountsByType.get(smartPlaylistType) ?? 0 };
      })
      .filter((entry): entry is { preset: SmartPlaylistPresentation; count: number } => entry !== null);
  }, [pinnedSmartPlaylistTypes, smartCounts, smartCountsByType, userId, showSaved]);

  const savedPlaylistUuids = useMemo(() => new Set(savedPlaylists.map((playlist) => playlist.uuid)), [savedPlaylists]);
  const visibleSavedSmartLimit =
    pinnedSmartCards.length > 0 && savedPlaylists.length > 0
      ? SAVED_GRID_LIMIT - Math.min(savedPlaylists.length, SAVED_GRID_LIMIT / 2)
      : SAVED_GRID_LIMIT;
  const visibleSavedSmartCards = useMemo(
    () => pinnedSmartCards.slice(0, visibleSavedSmartLimit),
    [pinnedSmartCards, visibleSavedSmartLimit],
  );
  const visibleSavedPlaylists = useMemo(
    () => savedPlaylists.slice(0, Math.max(SAVED_GRID_LIMIT - visibleSavedSmartCards.length, 0)),
    [savedPlaylists, visibleSavedSmartCards.length],
  );
  const savedOtherBoards = savedOtherBoardsCount ?? 0;
  const hasVisibleSavedItems = visibleSavedSmartCards.length + visibleSavedPlaylists.length > 0;

  const unsavedUserPlaylists = useMemo(() => {
    if (!showMine) return [];
    const seen = new Set<string>();
    return userPlaylists.filter((playlist) => {
      if (savedPlaylistUuids.has(playlist.uuid) || seen.has(playlist.uuid)) return false;
      seen.add(playlist.uuid);
      return true;
    });
  }, [savedPlaylistUuids, userPlaylists, showMine]);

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

  const renderForYouCard = useCallback(
    ({ item: card, index }: ListRenderItemInfo<ForYouCard>) =>
      card.kind === 'setter' ? (
        <DiscoverSetterPlaylistCard
          username={card.username}
          name={card.username}
          climbCount={card.count}
          variant="scroll"
          index={index}
          onOpen={goToSetterPlaylist}
        />
      ) : (
        <DiscoverSmartPlaylistCard
          smartType={card.preset.type}
          name={t(card.preset.titleI18nKey)}
          climbCount={card.count}
          color={card.preset.color}
          icon={card.preset.icon}
          variant="scroll"
          index={index}
          onOpen={goToSmartPlaylist}
          isPinned={pinnedSmartPlaylistTypeSet.has(card.preset.type)}
          onPin={smartPinsHydrated && showSaved ? handleToggleSmartPin : undefined}
        />
      ),
    [
      goToSetterPlaylist,
      goToSmartPlaylist,
      handleToggleSmartPin,
      pinnedSmartPlaylistTypeSet,
      smartPinsHydrated,
      showSaved,
      t,
    ],
  );
  const forYouInvalidation = useMemo(
    () => ({ pinnedSmartPlaylistTypeSet, smartPinsHydrated, showSaved, t }),
    [pinnedSmartPlaylistTypeSet, smartPinsHydrated, showSaved, t],
  );

  const renderLadderSetter = useCallback(
    ({ item: card, index }: ListRenderItemInfo<SetterCard>) => (
      <DiscoverSetterPlaylistCard
        username={card.username}
        name={card.username}
        climbCount={card.count}
        variant="scroll"
        index={index}
        onOpen={goToSetterPlaylist}
      />
    ),
    [goToSetterPlaylist],
  );

  const { showToast } = useToast();
  const { createPlaylist, pinPlaylist, unpinPlaylist } = usePlaylistMutations();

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
      if (!createBoard) return;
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
        if (created.isPublic) trackPlaylistMadePublic('create', created.boardType);
        setCreateVisible(false);
        showToast(t('bottomTabBar.createdPlaylistToast', { name: created.name }), 'success');
        // refetchUser() only refreshes useUserPlaylists' own useState store
        // (the Discover/all shelves). The Add-to-Playlist picker reads the
        // react-query ['userPlaylists'] cache instead, which that refetch never
        // touches — and the mobile QueryProvider wires no focus/online refetch,
        // so the new playlist would stay missing from the picker for the rest
        // of the session. Prepend it directly so it shows up immediately.
        queryClient.setQueryData<Playlist[]>(['userPlaylists'], (prev) => (prev ? [created, ...prev] : [created]));
        refetchUser();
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
    [createBoard, createPlaylist, queryClient, showToast, t, refetchUser],
  );

  const togglePlaylistPin = useCallback(
    async (playlistUuid: string, isPinned: boolean) => {
      try {
        if (isPinned) await unpinPlaylist(playlistUuid);
        else await pinPlaylist(playlistUuid);
        refetchUser();
        refetchSaved();
      } catch {
        showToast(t(isPinned ? 'library.pin.unpinFailed' : 'library.pin.pinFailed'), 'error');
      }
    },
    [pinPlaylist, refetchSaved, refetchUser, showToast, t, unpinPlaylist],
  );

  const renderOwnedPlaylist = useCallback(
    ({ item: playlist, index }: ListRenderItemInfo<Playlist>) => (
      <DiscoverPlaylistCard
        uuid={playlist.uuid}
        name={playlist.name}
        climbCount={playlist.climbCount}
        color={playlist.color}
        icon={playlist.icon}
        variant="scroll"
        index={index}
        onOpen={goToPlaylist}
        isPinned={playlist.isPinnedByMe}
        onPin={togglePlaylistPin}
      />
    ),
    [goToPlaylist, togglePlaylistPin],
  );

  // A widened scope can show playlists for other boards: their cards name the
  // board under the title, and the shelves make room for that line.
  const widened = scopeWidth !== 'layout';
  const bylineLines = widened ? 2 : 1;
  const formatPlaylistGradeBand = usePlaylistGradeBand();
  const canPinCommunity = isAuthenticated && showSaved;
  const renderCommunityPlaylist = useCallback(
    ({ item: playlist, index }: ListRenderItemInfo<DiscoverablePlaylist>) => (
      <DiscoverPlaylistCard
        uuid={playlist.uuid}
        name={playlist.name}
        climbCount={playlist.climbCount}
        color={playlist.color}
        icon={playlist.icon}
        variant="scroll"
        index={index}
        metaLabel={t('library.communityByline', {
          creatorName: playlist.creatorName,
          climbCount: t('detail.climbCount', { count: playlist.climbCount }),
        })}
        boardLabel={widened ? offScopeBoardLabel(playlist, activeBoard) : null}
        gradeLabel={formatPlaylistGradeBand(playlist.gradeSummary, playlist.boardType)}
        onOpen={goToPlaylist}
        // The pin state comes from Saved; with Saved hidden it is unknown, so no pin.
        isPinned={canPinCommunity && savedPlaylistUuids.has(playlist.uuid)}
        onPin={canPinCommunity ? togglePlaylistPin : undefined}
      />
    ),
    [
      activeBoard,
      canPinCommunity,
      formatPlaylistGradeBand,
      goToPlaylist,
      savedPlaylistUuids,
      t,
      togglePlaylistPin,
      widened,
    ],
  );
  const communityInvalidation = useMemo(
    () => ({ activeBoard, canPinCommunity, formatPlaylistGradeBand, savedPlaylistUuids, t, widened }),
    [activeBoard, canPinCommunity, formatPlaylistGradeBand, savedPlaylistUuids, t, widened],
  );
  // Boardsesh's lists: the shelf title names the maker, so the card keeps the
  // plain climb count instead of a "by Boardsesh" byline.
  const renderMadeByBoardsesh = useCallback(
    ({ item: playlist, index }: ListRenderItemInfo<DiscoverablePlaylist>) => (
      <DiscoverPlaylistCard
        uuid={playlist.uuid}
        name={playlist.name}
        climbCount={playlist.climbCount}
        color={playlist.color}
        icon={playlist.icon}
        variant="scroll"
        index={index}
        boardLabel={widened ? offScopeBoardLabel(playlist, activeBoard) : null}
        gradeLabel={formatPlaylistGradeBand(playlist.gradeSummary, playlist.boardType)}
        onOpen={goToPlaylist}
        isPinned={canPinCommunity && savedPlaylistUuids.has(playlist.uuid)}
        onPin={canPinCommunity ? togglePlaylistPin : undefined}
      />
    ),
    [
      activeBoard,
      canPinCommunity,
      formatPlaylistGradeBand,
      goToPlaylist,
      savedPlaylistUuids,
      togglePlaylistPin,
      widened,
    ],
  );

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
    if (previousUserReadRefresh.current === userReadRefresh) return;
    previousUserReadRefresh.current = userReadRefresh;
    refetchUser();
    refetchSaved();
    if (ladderNeeded) refetchOwnedOnScope();
  }, [userReadRefresh, refetchUser, refetchSaved, ladderNeeded, refetchOwnedOnScope]);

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
      refetchUser();
      refetchSaved();
      // A playlist made public on its own screen leaves the private count.
      if (ladderNeeded) refetchOwnedOnScope();
      if (followedSettersEnabled) void refetchFollowedSetters();
    }, [refetchUser, refetchSaved, ladderNeeded, refetchOwnedOnScope, followedSettersEnabled, refetchFollowedSetters]),
  );

  const showSignInPrompt = !isAuthenticated && !authLoading;

  const communityError =
    (showPopular && popular.hasError) ||
    (showNew && fresh.hasError) ||
    (showFollowing && following.hasError) ||
    (showMadeByBoardsesh && madeByBoardsesh.hasError);
  const hasAnyDiscoverContent =
    hasVisibleSavedItems ||
    savedOtherBoards > 0 ||
    unsavedUserPlaylists.length > 0 ||
    forYouCards.length > 0 ||
    followingItems.length > 0 ||
    madeItems.length > 0 ||
    popularItems.length > 0 ||
    newItems.length > 0 ||
    ladder !== null;
  const anyShelfLoading =
    userLoading ||
    (showSaved && savedLoading) ||
    smartCountsLoading ||
    followedSettersLoading ||
    (showPopular && (popular.isLoading || !communityReady)) ||
    (showNew && (fresh.isLoading || !communityReady)) ||
    (showFollowing && isAuthenticated && following.isLoading) ||
    (showMadeByBoardsesh && (madeByBoardsesh.isLoading || !communityReady)) ||
    profileLoading;

  // The first-page fetch of a shelf failed and the hub is empty — show a retry
  // rather than the "no playlists yet" empty state, which would mislead a user
  // who actually has playlists into thinking they have none.
  const showLoadError =
    (userError || (showSaved && savedError) || smartCountsError || communityError || followedSettersError) &&
    !hasAnyDiscoverContent &&
    !userLoading &&
    !followedSettersLoading;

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
  const handleRetryLoad = useCallback(() => {
    if (userError) refetchUser();
    if (savedError) refetchSaved();
    if (smartCountsError) void refetchSmartCounts();
    if (popular.hasError) refetchPopular();
    if (fresh.hasError) refetchNew();
    if (following.hasError) refetchFollowing();
    if (madeByBoardsesh.hasError) refetchMadeByBoardsesh();
    if (followedSettersError) void refetchFollowedSetters();
  }, [
    userError,
    savedError,
    smartCountsError,
    popular.hasError,
    fresh.hasError,
    following.hasError,
    madeByBoardsesh.hasError,
    followedSettersError,
    refetchUser,
    refetchSaved,
    refetchSmartCounts,
    refetchPopular,
    refetchNew,
    refetchFollowing,
    refetchMadeByBoardsesh,
    refetchFollowedSetters,
  ]);

  // Pull to refresh (HIG Refresh content controls): every visible shelf. The
  // playlist hooks report progress through their loading flags, the React Query
  // sources through their promises; the spinner waits for both.
  const handlePullRefresh = useCallback(() => {
    if (ownedWanted) refetchUser();
    if (showSaved) refetchSaved();
    if (showPopular) refetchPopular();
    if (showNew) refetchNew();
    if (showFollowing && isAuthenticated) refetchFollowing();
    if (showMadeByBoardsesh) refetchMadeByBoardsesh();
    if (ladderNeeded) refetchOwnedOnScope();
    return Promise.all([
      smartCountsWanted ? refetchSmartCounts() : undefined,
      followedSettersEnabled ? refetchFollowedSetters() : undefined,
    ]);
  }, [
    ownedWanted,
    showSaved,
    showPopular,
    showNew,
    showFollowing,
    showMadeByBoardsesh,
    ladderNeeded,
    isAuthenticated,
    smartCountsWanted,
    followedSettersEnabled,
    refetchUser,
    refetchSaved,
    refetchPopular,
    refetchNew,
    refetchFollowing,
    refetchMadeByBoardsesh,
    refetchOwnedOnScope,
    refetchSmartCounts,
    refetchFollowedSetters,
  ]);
  const pullRefresh = usePullRefresh(
    handlePullRefresh,
    userPlaylistsLoading ||
      savedLoading ||
      popular.isLoading ||
      fresh.isLoading ||
      following.isLoading ||
      madeByBoardsesh.isLoading,
  );

  const emptyState = showLoadError
    ? 'error'
    : showOfflineState
      ? 'offline'
      : isAuthenticated && !anyShelfLoading && !hasAnyDiscoverContent
        ? 'empty'
        : (authLoading || tokenLoading) && !hasAnyDiscoverContent
          ? 'loading'
          : 'none';

  const popularTitle = shelfScopeName
    ? t('library.sections.popularOn', { board: shelfScopeName })
    : t('library.sections.popularEverywhere');
  const newTitle = shelfScopeName
    ? t('library.sections.newOn', { board: shelfScopeName })
    : t('library.sections.newEverywhere');
  // The capsule already names the layout, so the default width keeps the plain
  // title; a widened scope says how wide, like the community shelves.
  const madeTitle =
    scopeWidth === 'layout'
      ? t('library.sections.madeByBoardsesh')
      : shelfScopeName
        ? t('library.sections.madeByBoardseshFor', { board: shelfScopeName })
        : t('library.sections.madeByBoardseshEverywhere');

  // The ladder takes the place of the first visible community shelf's tail: the
  // shelf keeps the few playlists it has, and the second community shelf (the
  // same few, newest first) stays out of the way.
  const ladderSlot: DiscoverSectionId | null = ladder ? (showPopular ? 'popular' : showNew ? 'new' : null) : null;
  // While the ladder shows, Boardsesh's lists are its first rung instead of a
  // shelf of their own. Until the community total lands, neither draws them, so
  // the shelf does not jump from its slot into the ladder.
  const ladderPending =
    !!activeBoard && scopeWidth !== 'all' && ladderShelf !== null && (!communityReady || ladderShelf.isLoading);
  const madeShelf = (title: string): ReactNode =>
    madeByBoardsesh.isLoading || madeItems.length > 0 ? (
      <PlaylistShelf
        title={title}
        loading={madeByBoardsesh.isLoading && madeItems.length === 0}
        isLoadingMore={madeByBoardsesh.isLoadingMore}
        hasMore={madeByBoardsesh.hasMore}
        onEndReached={madeByBoardsesh.loadMore}
        items={madeItems}
        renderItem={renderMadeByBoardsesh}
        keyExtractor={playlistKey}
        extraData={communityInvalidation}
        bylineLines={bylineLines}
      />
    ) : null;
  const ladderNode =
    ladder && activeBoard ? (
      <DiscoverScopeLadder
        ladder={ladder}
        brandLabel={discoverBrandLabel(activeBoard.boardType)}
        boardTypeIsMoonBoard={activeBoard.boardType === 'moonboard'}
        layoutName={ladderLayoutName}
        onWiden={setWidth}
        onMakePublic={handleMakePublic}
        madeByBoardseshShelf={
          showMadeByBoardsesh && shelfScopeName
            ? madeShelf(t('library.sections.madeByBoardseshFor', { board: shelfScopeName }))
            : null
        }
        settersShelf={
          ladderSetterCards.length > 0 || (laddersSettersEnabled && ladderSetters.isLoading) ? (
            <PlaylistShelf
              title={t('library.ladder.settersOn', {
                board: discoverLayoutLabel(activeBoard.boardType, activeBoard.layoutId, activeBoard.name),
              })}
              loading={laddersSettersEnabled && ladderSetters.isLoading && ladderSetterCards.length === 0}
              hasMore={false}
              onEndReached={noMoreCards}
              items={ladderSetterCards}
              renderItem={renderLadderSetter}
              keyExtractor={setterCardKey}
            />
          ) : null
        }
      />
    ) : null;

  const communityShelf = (
    title: string,
    shelf: typeof popular,
    items: DiscoverablePlaylist[],
    onSeeAll: () => void,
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
        renderItem={renderCommunityPlaylist}
        keyExtractor={playlistKey}
        extraData={communityInvalidation}
        bylineLines={bylineLines}
      />
    ) : null;

  const sectionNodes: Record<DiscoverSectionId, () => ReactNode> = {
    saved: () =>
      isAuthenticated && (hasVisibleSavedItems || savedOtherBoards > 0) ? (
        <DiscoverSavedGrid
          onSeeAll={savedPlaylists.length > 0 ? openSavedPlaylists : undefined}
          otherBoardsCount={savedOtherBoards}
          onOpenOtherBoards={openSavedPlaylists}
        >
          {visibleSavedSmartCards.map(({ preset, count }, index) => (
            <View key={preset.type} style={discoverGridItemStyle}>
              <DiscoverSmartPlaylistCard
                smartType={preset.type}
                name={t(preset.titleI18nKey)}
                climbCount={count}
                color={preset.color}
                icon={preset.icon}
                variant="grid"
                index={index}
                onOpen={goToSmartPlaylist}
                isPinned={pinnedSmartPlaylistTypeSet.has(preset.type)}
                onPin={smartPinsHydrated ? handleToggleSmartPin : undefined}
              />
            </View>
          ))}
          {visibleSavedPlaylists.map((playlist, index) => (
            <View key={playlist.uuid} style={discoverGridItemStyle}>
              <DiscoverPlaylistCard
                uuid={playlist.uuid}
                name={playlist.name}
                climbCount={playlist.climbCount}
                color={playlist.color}
                icon={playlist.icon}
                variant="grid"
                index={visibleSavedSmartCards.length + index}
                onOpen={goToPlaylist}
                isPinned={playlist.isPinnedByMe}
                onPin={togglePlaylistPin}
              />
            </View>
          ))}
        </DiscoverSavedGrid>
      ) : null,
    mine: () =>
      isAuthenticated && (userLoading || unsavedUserPlaylists.length > 0) ? (
        <PlaylistShelf
          title={t('library.allPlaylists.title')}
          actionLabel={userPlaylists.length > 0 ? t('library.allPlaylists.seeAll') : undefined}
          onActionPress={userPlaylists.length > 0 ? openAllPlaylists : undefined}
          loading={userLoading && unsavedUserPlaylists.length === 0}
          isLoadingMore={userLoadingMore}
          hasMore={userHasMore || userLoadMoreError}
          onEndReached={userLoadMoreError ? retryLoadMoreUser : loadMoreUser}
          items={unsavedUserPlaylists}
          renderItem={renderOwnedPlaylist}
          keyExtractor={playlistKey}
        />
      ) : null,
    forYou: () =>
      isAuthenticated && userId && (smartCountsLoading || followedSettersLoading || forYouCards.length > 0) ? (
        <PlaylistShelf
          title={t('library.sections.forYou')}
          loading={(smartCountsLoading || followedSettersLoading) && forYouCards.length === 0}
          isLoadingMore={(smartCountsLoading || followedSettersLoading) && forYouCards.length > 0}
          hasMore={false}
          onEndReached={noMoreCards}
          items={forYouCards}
          renderItem={renderForYouCard}
          keyExtractor={forYouCardKey}
          extraData={forYouInvalidation}
        />
      ) : null,
    madeByBoardsesh: () => (ladderSlot !== null || ladderPending ? null : madeShelf(madeTitle)),
    following: () =>
      isAuthenticated
        ? communityShelf(t('library.sections.following'), following, followingItems, openFollowing)
        : null,
    popular: () => (
      <>
        {communityShelf(popularTitle, popular, popularItems, openPopular)}
        {ladderSlot === 'popular' ? ladderNode : null}
      </>
    ),
    new: () =>
      ladderSlot === 'popular' ? null : (
        <>
          {communityShelf(newTitle, fresh, newItems, openNew)}
          {ladderSlot === 'new' ? ladderNode : null}
        </>
      ),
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
      sections={sectionLayout.order
        .filter((sectionId) => sectionLayout.visible[sectionId])
        .map((sectionId) => (
          <View key={sectionId}>{sectionNodes[sectionId]()}</View>
        ))}
      footer={
        emptyState === 'none' || emptyState === 'empty' ? (
          <View style={styles.customize}>
            <TextAction label={t('library.customizeDiscover')} onPress={openDiscoverSettings} chevron />
          </View>
        ) : null
      }
      chrome={
        <DiscoverTopChrome
          canCreate={isAuthenticated}
          onCreate={handleCreatePress}
          onOpenBoardSwitcher={() => router.push({ pathname: '/boards', params: { returnTo: '/(tabs)/discover' } })}
          onHeightChange={setChromeHeight}
          scrollEdge={scrollEdge.backdrop}
        >
          <DiscoverScopeCapsule board={activeBoard} width={scopeWidth} widths={widths} onChange={setWidth} />
        </DiscoverTopChrome>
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
  customize: { flexDirection: 'row', justifyContent: 'center', paddingVertical: spacing[4] },
});
