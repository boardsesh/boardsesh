// @vitest-environment jsdom
// Real drawer, wall controls and hold placements. Record which climb gets
// drawn and which button can commit it, including while driving (#5099).
import { getPlaylistRenderBoardTarget } from '../../../lib/playlists/playlist-climb-render-board';
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as renderInitial, act, renderHook } from '@testing-library/react';
import { Children, Fragment, createElement, isValidElement, useEffect, useRef, type ReactNode } from 'react';
import { DeferredBoard } from '../DeferredBoard';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { ClimbQueueItem } from '@boardsesh/queue';
import { BoardPresenceClientContext, type BoardPresenceClient } from '@boardsesh/board-presence-react';
import type { LayoutChangeEvent } from 'react-native';
import { clearOpeningLayoutCache } from '../opening-layout-cache';
import type { BoardConfig } from '../play-drawer-types';
import type { SwitchBoardTarget } from '../../../lib/boards/switch-board-target';
import type { SwitchBoardOutcome } from '../../../lib/boards/use-switch-board';
import type { SwipePager } from '../use-swipe-pager';
import { publishHingeStatus, resetHingeStatusForTests } from '../../../lib/device-hinge-store';
import './helpers/unopened-player-sheets';
vi.mock('../SharedClimbNotice', () => ({ SharedClimbNotice: () => null }));
type Props = Record<string, unknown>;
vi.mock('../use-comp-wall-control', () => ({ useCompWallControl: (model: unknown) => model }));
const recorded = vi.hoisted(() => ({
  board: [] as Props[],
  boardMounts: 0,
  boardUnmounts: 0,
  headers: [] as Props[],
  topBar: [] as Props[],
  actionBar: [] as Props[],
  deferredSections: [] as Props[],
  playbackFrames: [] as Array<string | null>,
  logAscent: [] as Props[],
  favoriteStatus: [] as Props[],
  playback: [] as Props[],
  angleSheet: [] as Props[],
  lightbulb: [] as { canRelay?: boolean; onRelayToHolder?: () => void }[],
  scroll: [] as Props[],
  firstScreen: [] as Props[],
  sectionsSheet: [] as Props[],
  actionsMenu: [] as Props[],
  pinnedSheets: new Map<string, Props>(),
  scrollGate: [] as Props[],
  headerLayout: undefined as ((event: LayoutChangeEvent) => void) | undefined,
  boardLayout: undefined as ((event: LayoutChangeEvent) => void) | undefined,
}));
const quantumControl = vi.hoisted(() => ({ driving: false, stopDriving: vi.fn(async () => {}) }));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () =>
    quantumControl.driving
      ? { status: 'connected', drivingSlot: 1, drivingPhase: 'live', player: null, roster: null }
      : null,
  useOptionalQuantumBluetoothActions: () => ({ stopDriving: quantumControl.stopDriving }),
}));
const viewport = vi.hoisted(() => ({ width: 390, height: 844, fontScale: 1 }));
// Web: the content gesture skips the native scroll-intent composition.
const platform = vi.hoisted(() => ({ OS: 'web' as 'web' | 'ios' }));
const setCurrentClimb = vi.hoisted(() => vi.fn());
const playNext = vi.hoisted(() => vi.fn(async () => 'added'));
const toggleFavorite = vi.hoisted(() => vi.fn());
const dismissGestureRef = vi.hoisted(() => ({ current: undefined as unknown }));
// `crew` is the roster's crew (`useIsCrewSession`); null reads `shared`. The two
// differ while the browse latch outlives a crew that just left.
const crew = vi.hoisted(() => ({ shared: false, crew: null as boolean | null }));
const crewGymBoard = vi.hoisted(() => ({
  held: false,
  sessionBoardPath: '',
  boards: [] as UserBoard[],
  memberUserIds: new Set<string>(),
  target: null as Pick<UserBoard, 'boardId' | 'uuid'> | null,
}));
// The real presence hook's snapshots, member matching and live events have
// their own integration tests. Here the actual player must use its answer for
// BOTH the wall-button model and the runner, rather than trust the path alone.
vi.mock('../../../lib/boards/use-crew-gym-board-held', () => ({
  useCrewGymBoardHeld: (board: Pick<UserBoard, 'boardId' | 'uuid'> | null) => {
    crewGymBoard.target = board;
    return board !== null && crewGymBoard.held;
  },
}));
vi.mock('../../../providers/queue/queue-contexts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../providers/queue/queue-contexts')>()),
  useSessionBoardPath: () => crewGymBoard.sessionBoardPath,
}));
// `wall-swipe-to-drive` (#7113). Off by default here, so the older tests keep
// today's button; the swipe's own tests turn it on.
const swipeToDrive = vi.hoisted(() => ({ on: false }));
const wallClimbState = vi.hoisted(() => ({ uuid: null as string | null, sentAt: null as string | null }));
const boardSheet = vi.hoisted(() => ({ props: [] as Props[], opened: vi.fn() }));
const wallControlTapped = vi.hoisted(() => vi.fn());
const wallControlShown = vi.hoisted(() => vi.fn());
const disconnectAllBluetooth = vi.hoisted(() => vi.fn());
const wallHaptics = vi.hoisted(() => ({ hapticWarning: vi.fn(), hapticMedium: vi.fn(), hapticLight: vi.fn() }));
const announceQueued = vi.hoisted(() => vi.fn());
const queueState = vi.hoisted(() => ({
  queue: [] as unknown[],
  currentClimbQueueItem: null as unknown,
  // The list the climb on the wall walks: none unless a case hands one.
  suggestionSource: null as unknown,
}));
// What the prefetch walk hands back, per case. Empty by default: most cases here
// assert on the displayed board, not on what is warmed ahead of it.
const prefetchWalk = vi.hoisted(() => ({ items: [] as unknown[] }));
const navigation = vi.hoisted(() => ({
  state: {
    nextItem: null as unknown,
    prevItem: null as unknown,
    canNext: false,
    canPrevious: false,
  },
}));

// What the playback hook reports: a static climb unless a case animates one.
const playbackState = vi.hoisted(() => ({ isAnimatable: false, currentFrameString: '' }));

const drawerSections = vi.hoisted(() => ({
  defaults: {
    activeHolds: false,
    logbook: true,
    climberLogs: true,
    setterNotes: true,
    betaVideos: true,
    boardseshGrade: true,
    community: true,
    similarClimbs: true,
  },
  sections: {} as Record<string, boolean>,
  ready: true,
}));
// The wall button's frost follows the board only without Reduce Motion (PlayCore); off here.
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/play-drawer-sections-preference', () => {
  const order = Object.keys(drawerSections.defaults);
  return {
    DEFAULT_PLAY_DRAWER_SECTIONS: drawerSections.defaults,
    DEFAULT_PLAY_DRAWER_SECTION_ORDER: order,
    PLAY_DRAWER_SECTION_IDS: order,
    usePlayDrawerSectionsPreference: () => ({
      sections: drawerSections.sections,
      order,
      ready: drawerSections.ready,
      setSection: vi.fn(),
      setAll: vi.fn(),
    }),
  };
});
vi.mock('../use-deliberate-scroll-gesture', () => ({
  useDeliberateScrollGesture: (options: Props) => {
    recorded.scrollGate.push(options);
    return {};
  },
}));
vi.mock('../PlayDrawerSectionsSheet', () => ({
  PlayDrawerSectionsSheet: (props: Props) => {
    recorded.sectionsSheet.push(props);
    return null;
  },
}));

// --- Host platform -----------------------------------------------------------
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
  View: ({
    children,
    onLayout,
    style,
    testID,
    ref,
    accessibilityElementsHidden,
    importantForAccessibility,
  }: {
    children?: ReactNode;
    onLayout?: (event: LayoutChangeEvent) => void;
    style?: Props[] | Props;
    testID?: string;
    ref?: unknown;
    accessibilityElementsHidden?: boolean;
    importantForAccessibility?: string;
  }) => {
    // What a screen reader can't reach, so a case can say nothing hides the controls.
    const a11yHidden =
      accessibilityElementsHidden === true || importantForAccessibility === 'no-hide-descendants' ? 'true' : undefined;
    const firstScreenStyle = Array.isArray(style)
      ? style.find((entry) => entry && 'height' in entry && 'paddingTop' in entry)
      : undefined;
    if (firstScreenStyle) {
      recorded.firstScreen.push(firstScreenStyle);
    }
    // Identify the measured board viewport by its content: its resting gutter
    // now belongs inside the full-width carousel, not on this container.
    // PlayStageView receives the board and its overlays through a fragment.
    // React Native flattens it; Children.toArray alone does not.
    const containsBoard = (nodes: ReactNode): boolean =>
      Children.toArray(nodes).some(
        (child) =>
          isValidElement<{ children?: ReactNode }>(child) &&
          (child.type === DeferredBoard || (child.type === Fragment && containsBoard(child.props.children))),
      );
    if (onLayout && containsBoard(children)) {
      recorded.boardLayout = onLayout;
    }
    // Geometry telemetry has a ref-bearing wrapper without a style, too. The
    // title header remains the unreffed measurement this suite drives.
    else if (onLayout && !style && ref == null && testID !== 'play-drawer-controls-region') {
      recorded.headerLayout = onLayout;
    }
    if (testID === 'play-drawer-tabletop-controls') {
      return createElement('div', { 'data-testid': testID }, children);
    }
    if (testID === 'play-drawer-controls-region') {
      const flattened = Object.assign({}, ...[style].flat(10).filter(Boolean)) as Props;
      return createElement(
        'div',
        {
          'data-testid': testID,
          'data-min-height': flattened.minHeight,
          'data-z-index': flattened.zIndex,
          'data-a11y-hidden': a11yHidden,
        },
        children,
      );
    }
    return createElement('div', { 'data-a11y-hidden': a11yHidden }, children);
  },
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFillObject: {} },
  Platform: {
    get OS() {
      return platform.OS;
    },
    select: (spec: Record<string, unknown>) => spec[platform.OS] ?? spec.default,
  },
  PixelRatio: { get: () => 3 },
  useWindowDimensions: () => viewport,
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
}));
vi.mock('react-native-mmkv', () => {
  const store = new Map<string, string>();
  return {
    createMMKV: () => ({
      getString: (key: string) => store.get(key),
      set: (key: string, value: string) => store.set(key, value),
      remove: (key: string) => store.delete(key),
      clearAll: () => store.clear(),
    }),
  };
});
vi.mock('react-native-gesture-handler', () => ({
  // RNGH 3's default component cannot coordinate with the player's builders.
  ScrollView: () => {
    throw new Error('The player must use the legacy scroll handler on RNGH 3');
  },
  LegacyScrollView: ({ children, ...props }: { children?: ReactNode } & Props) => {
    recorded.scroll.push(props);
    return createElement('div', null, children);
  },
  GestureDetector: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  // Native platforms compose the dismiss and scroll-intent gestures.
  Gesture: { Simultaneous: (...gestures: unknown[]) => ({ gestures }) },
}));
vi.mock('react-native-reanimated', async () => ({
  default: { View: (await import('react-native')).View, createAnimatedComponent: (component: unknown) => component },
  useAnimatedStyle: () => ({}),
  useAnimatedReaction: () => undefined,
  useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
  runOnJS: (fn: unknown) => fn,
}));
vi.mock('expo-router', () => ({ router: { dismiss: vi.fn() } }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'random-uuid' }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

// The stored board stays put while the preview changes size or angle.
const gradeRead = vi.hoisted(() => ({ isLoading: false, data: undefined as Climb | undefined }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: { uuid: 'gym-kilter', boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 },
    isPending: false,
  }),
}));

// --- Shared packages ---------------------------------------------------------
// Navigation is driven per-case so a peek can be aimed at another board.
// `@boardsesh/board-config` and `lib/board-details` stay REAL: the resolver
// reads real layouts, sizes and hold placements, which is the whole question.
vi.mock('@boardsesh/play-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/play-view')>()),
  // Real: PlayDrawer calls this to resolve the navigation source (#5403); every
  // case here drives navigation through the canned `navigation.state` above, so
  // it only ever sees a null preview item and returns the (irrelevant) source.
  resolveNavigationSuggestionSource: (await importOriginal<typeof import('@boardsesh/play-view')>())
    .resolveNavigationSuggestionSource,
  findUpcomingQueueItemsWithSuggestions: () => prefetchWalk.items,
  computeNavigationTargetsWithSuggestions: () => navigation.state,
  countRemainingQueueItemsWithSuggestions: () => 0,
  boardSupportsMirroring: () => true,
}));
vi.mock('@boardsesh/analytics', async (importOriginal) => ({
  SHARED_EVENTS: {
    ClimbShared: 'Climb Shared',
    FavoriteToggle: 'Favorite Toggle',
    QuickTickOpened: 'Quick Tick Opened',
  },
  // Pure: the reason a preview reports is the real rule.
  wallControlPreviewReason: (await importOriginal<typeof import('@boardsesh/analytics')>()).wallControlPreviewReason,
}));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
const queueAnalytics = vi.hoisted(() => ({ navigation: vi.fn(), sheetOpened: vi.fn() }));
vi.mock('../../../lib/queue-navigation-analytics', () => ({
  trackQueueNavigation: queueAnalytics.navigation,
  trackQueueSheetOpened: queueAnalytics.sheetOpened,
}));

// --- Children ----------------------------------------------------------------
vi.mock('../DeferredBoard', () => ({
  DeferredBoard: (props: Props) => {
    useEffect(() => {
      recorded.boardMounts += 1;
      return () => {
        recorded.boardUnmounts += 1;
      };
    }, []);
    recorded.board.push(props);
    return createElement('div', { 'data-testid': 'board' });
  },
}));
// The tablet rule (#7000) reads the device's chrome; here it is a switch.
const miniPlayerBeside = vi.hoisted(() => ({ mirrors: false }));
vi.mock('../use-mini-player-mirrors', () => ({ useMiniPlayerMirrorsPlayer: () => miniPlayerBeside.mirrors }));
// The bar records the board control model flattened (#7000), so the assertions
// read the state, the holder, and each view's tap and hold through one handler.
vi.mock('../PlayDrawerActionBar', () => ({
  PlayDrawerActionBar: (props: Props) => {
    const model = props.wallControl as
      | { state: string | null; holder: string | null; longPress: string | null; holderFace: unknown }
      | undefined;
    const press = props.onWallControlPress as ((control: string) => void) | undefined;
    const hold = props.onWallControlLongPress as ((control: string) => void) | undefined;
    const holdable = model?.longPress === 'sheet' && hold !== undefined;
    recorded.actionBar.push({
      ...props,
      wallControlState: model?.state ?? null,
      wallHolder: model?.holder ?? null,
      commitLabel: (model as { labelKey?: string } | undefined)?.labelKey === 'setActive' ? 'setActive' : 'putOnWall',
      onWallControl: press ? () => press('button') : undefined,
      onLightbulb: press ? () => press('bulb') : undefined,
      onWallControlLongPress: holdable ? () => hold('button') : undefined,
      onLightbulbLongPress: holdable ? () => hold('bulb') : undefined,
    });
    return createElement('div', { 'data-testid': 'action-bar' });
  },
}));
vi.mock('../DeferredSections', async () => {
  const { useContext } = await import('react');
  const { PlaybackFrameContext } = await import('../playback-frame-context');
  return {
    DeferredSections: (props: Props) => {
      recorded.deferredSections.push(props);
      // What Active holds would read: the playback frame comes by context, not props.
      recorded.playbackFrames.push(useContext(PlaybackFrameContext));
      return createElement('div', { 'data-testid': 'deferred-sections' });
    },
  };
});
vi.mock('../../LogAscentSheet', () => ({
  LogAscentSheet: (props: Props) => {
    recorded.logAscent.push(props);
    return createElement('div', { 'data-testid': 'log-ascent' });
  },
}));
vi.mock('../WallStatePill', () => ({ WallStatePill: () => null }));
vi.mock('../TrackEndCard', () => ({ TrackEndCard: () => null }));
vi.mock('../../onboarding/PlayerPreviewTip', () => ({ PlayerPreviewTip: () => null }));
vi.mock('../WorkoutRunnerOverlay', () => ({ WorkoutRunnerOverlay: () => null }));
vi.mock('../../EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../BoardRenderUnavailable', () => ({ BoardRenderUnavailable: () => null }));
vi.mock('../../playback/PlaybackControls', () => ({ PlaybackControls: () => null }));
vi.mock('../PlayDrawerStatusBarScrim', () => ({ PlayDrawerStatusBarScrim: () => null }));
vi.mock('../PlayDrawerHeader', () => ({
  useLivePlayDrawerHeaderModel: (props: Props) =>
    props.climb
      ? {
          headerProps: props,
          reduceMotion: false,
          layoutFingerprint: JSON.stringify(props.climb),
        }
      : null,
  describePlayDrawerGrade: () => 'V5',
  PreparedPlayDrawerHeader: ({ model, ...props }: { model: { headerProps: Props } } & Props) => {
    recorded.headers.push({ ...model.headerProps, ...props });
    return null;
  },
  LivePlayDrawerHeader: (props: Props) => {
    recorded.headers.push(props);
    return null;
  },
}));
// The workout position (#5379) has its own suites; here only that the top bar
// is handed the position of the climb on screen.
vi.mock('../use-workout-stage-label', () => ({
  useWorkoutQueueUuids: () => [],
  useWorkoutStageParts: (_run: unknown, _queueUuids: unknown, queueItemUuid: string | null | undefined) =>
    queueItemUuid
      ? { name: `stage:${queueItemUuid}`, count: '2 of 5', accessibilityLabel: `stage:${queueItemUuid}, 2 of 5` }
      : null,
}));
vi.mock('../PlayListContext', () => ({
  PlayListContext: (props: Props) => {
    recorded.topBar.push(props);
    return null;
  },
}));
vi.mock('../SwipeableHeader', () => ({
  SwipeableHeader: ({ current, previous, next }: { current?: ReactNode; previous?: ReactNode; next?: ReactNode }) =>
    createElement('div', null, previous, current, next),
}));
vi.mock('../AngleSelectorSheet', () => ({
  AngleSelectorSheet: (props: Props) => {
    recorded.angleSheet.push(props);
    return null;
  },
}));
// The player's ⋯. Its rows have their own suite; here only what the drawer
// hands it: the board, the gate and the player's own sheet openers.
vi.mock('../PlayDrawerActionsMenu', () => ({
  PlayDrawerActionsMenu: (props: Props) => {
    recorded.actionsMenu.push(props);
    return null;
  },
}));
// The lost-hold banner and the Remix handoff behind it reach native modules this suite has
// no runtime for: the banner through the design-system Button, the handoff through Sentry.
vi.mock('../LostHoldsBanner', () => ({ LostHoldsBanner: () => null }));
vi.mock('../../create-climb/use-create-climb-navigation', () => ({
  useCreateClimbNavigation: () => ({ openRemix: vi.fn(), openEdit: vi.fn(), resetActionGuard: vi.fn() }),
}));
vi.mock('../../AddBetaVideoSheet', () => ({
  AddBetaVideoSheet: (props: Props) => {
    recorded.pinnedSheets.set('beta', props);
    return null;
  },
}));
vi.mock('../../AddToPlaylistSheet', () => ({
  AddToPlaylistSheet: (props: Props) => {
    recorded.pinnedSheets.set('playlist', props);
    return null;
  },
}));
vi.mock('../../report-climb/ReportClimbSheet', () => ({
  ReportClimbSheet: (props: Props) => {
    recorded.pinnedSheets.set('report', props);
    return null;
  },
}));
vi.mock('../../../providers/feature-flags-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../providers/feature-flags-provider')>()),
  useWallSwipeToDriveEnabled: () => swipeToDrive.on,
}));
vi.mock('../../ble/BleControlSheetHost', () => ({
  BleControlSheetHost: (props: Props) => {
    boardSheet.props.push(props);
    return null;
  },
}));
vi.mock('../../queue-control/RestTimerPillHost', () => ({ RestTimerPillHost: () => null }));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }),
  useChromeIconButtonSize: () => 44,
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { secondaryLabel: 'secondaryLabel' } }),
}));

// --- Hooks / providers -------------------------------------------------------
vi.mock('../../../providers/queue-provider', () => ({
  useQueueData: () => queueState,
  useQueueActions: () => ({
    getQueueSnapshot: () => queueState,
    setCurrentClimb,
    playNext,
    nextClimb: vi.fn(),
    previousClimb: vi.fn(),
    addToQueue: vi.fn(async () => 'added'),
  }),
  useQueueSessionId: () => ({ sessionId: null }),
  useQueueSessionControls: () => ({ sessionMemberUserIds: crewGymBoard.memberUserIds }),
  // Solo unless a case says otherwise (the busy-wall question needs a crew):
  // the crew gate is off, so gestures commit as they always have.
  useIsSharedSession: () => crew.shared,
  useIsCrewSession: () => crew.crew ?? crew.shared,
  usePlaylistSuggestionSource: () => queueState.suggestionSource,
}));
// Null (no Bluetooth transport) unless a case hands the player a context, as
// the #4979 stale-climb hold cases do.
const bluetoothContext = vi.hoisted(() => ({ value: null as Props | null }));
vi.mock('../../../providers/bluetooth-provider', () => ({
  useOptionalBluetoothContext: () => bluetoothContext.value,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../lib/graphql/hooks', () => ({
  // The preview angle re-anchor asks for the climb at the live angle; nothing
  // here pins a preview at another angle, so it never resolves.
  useClimb: () => gradeRead,
  useGymBoards: () => ({ data: crewGymBoard.boards.length > 0 ? crewGymBoard.boards : undefined }),
  useProfile: () => ({ data: undefined }),
  useToggleFavorite: () => ({ mutate: toggleFavorite }),
  useFavoriteStatus: (boardName: string, uuid: string | null, angle: number) => {
    recorded.favoriteStatus.push({ boardName, uuid, angle });
    return { data: undefined };
  },
}));
vi.mock('../../../hooks/use-display-grade', () => ({ useDisplayGrade: () => ({ boardseshActive: false }) }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => null }));
vi.mock('../../../hooks/use-share-climb', () => ({ useShareClimb: () => vi.fn() }));
vi.mock('../../../hooks/use-mounted-on-first-open', () => ({ useMountedOnFirstOpen: (open: boolean) => open }));
vi.mock('../use-mobile-playback', () => ({
  useMobilePlayback: (args: Props) => {
    recorded.playback.push(args);
    return { ...playbackState };
  },
}));
vi.mock('../use-drawer-dismiss-gesture', () => ({
  useDrawerDismissGesture: () => ({
    gesture: { enabled: () => ({}) },
    translateY: { value: 0 },
    gestureRef: dismissGestureRef,
  }),
}));
vi.mock('../use-play-drawer-wake-lock', () => ({ usePlayDrawerWakeLock: () => undefined }));
// The lit-climb read reaches board presence → the ws client → secure storage;
// none of that is under test here, and the wall is dark for every case.
vi.mock('../use-wall-climb', () => ({
  useWallClimb: () => ({ uuid: wallClimbState.uuid, name: wallClimbState.uuid, sentAt: wallClimbState.sentAt }),
  usePresenceClearedClimbUuid: () => null,
}));
// The status-line cases drive a wall and pick a ledless board; the wall-control
// cases (#7000) also hold the link and say what a bare tap would do.
const lightbulbState = vi.hoisted(() => ({
  lit: false,
  ledless: false,
  localConnected: false,
  pressAction: 'noop' as string,
  holderIsAuthoritative: false,
  onPress: vi.fn(),
  connect: vi.fn(async () => true),
  moveToClimbBoard: vi.fn(async () => true),
}));
vi.mock('../../ble/use-lightbulb-control', () => ({
  useLightbulbControl: (options: { canRelay?: boolean; onRelayToHolder?: () => void }) => {
    recorded.lightbulb.push(options);
    return {
      lit: lightbulbState.lit,
      localConnected: lightbulbState.localConnected,
      pending: false,
      onPress: lightbulbState.onPress,
      connect: lightbulbState.connect,
      moveToClimbBoard: lightbulbState.moveToClimbBoard,
      pressAction: lightbulbState.pressAction,
      holderIsAuthoritative: lightbulbState.holderIsAuthoritative,
      ledless: lightbulbState.ledless,
    };
  },
}));
vi.mock('../../../lib/analytics-board-connect', () => ({ trackBoardControlsOpened: boardSheet.opened }));
vi.mock('../../../lib/ble/bluetooth-status-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/ble/bluetooth-status-store')>()),
  disconnectAllBluetooth,
}));
vi.mock('../../../lib/analytics-wall-control', () => ({
  trackWallControlTapped: wallControlTapped,
  trackWallControlShown: wallControlShown,
  trackDriveModeEnded: vi.fn(),
  trackDriveModeStarted: vi.fn(),
}));
vi.mock('../copy-climb-name', () => ({ copyClimbName: vi.fn() }));
const selectionHaptic = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/haptics', () => ({
  hapticSuccess: vi.fn(),
  hapticMedium: wallHaptics.hapticMedium,
  hapticWarning: wallHaptics.hapticWarning,
  hapticLight: wallHaptics.hapticLight,
  hapticSelection: selectionHaptic,
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued }));

const { PlayCore: PlayDrawer } = await import('../PlayCore');
const { formatRenderBoardLabel } = await import('../../../lib/boards/climb-render-board');
const { setSetting, resetAllSettings } = await import('../../../settings');
const { resetWallCleared } = await import('../../ble/wall-cleared-store');
const {
  getDriveMode,
  isDrivingStoppedForLink,
  markDriveLive,
  enterDriveMode,
  resetDriveModeForTests,
  startAlwaysDrive,
} = await import('../drive-mode-store');

/** Always drive the wall's drive, as `DriveModeWatcher` starts it once this phone's link is up. */
function driveTheWall(): void {
  setSetting('alwaysDrive', true);
  startAlwaysDrive({ sessionId: null, boardId: null });
}

// The Original 12x12 the climber switched TO.
const TWELVE_BY_TWELVE = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

function climbOn(boardType: string, layoutId: number, angle: number, uuid: string): Climb {
  return {
    uuid,
    name: `Climb ${uuid}`,
    frames: 'p1145r15',
    difficulty: '7A',
    boardType,
    layoutId,
    angle,
  } as unknown as Climb;
}

function queueItem(climb: Climb, uuid: string): ClimbQueueItem {
  return { uuid, climb } as unknown as ClimbQueueItem;
}

// A smaller wall on the SAME Kilter layout, so a climb set on the 12x12 needs
// an upsize rather than another board.
const SMALL_TWELVE_LAYOUT = { boardName: 'kilter', layoutId: 1, sizeId: 14, setIds: '1,20', angle: 40 };

// A Kilter Homewall climb (layout 8) — the board the climber was browsing.
const HOMEWALL_CLIMB = climbOn('kilter', 8, 30, 'HOMEWALL00000000000000000000AAAA');
// A climb that genuinely belongs to the selected 12x12.
const TWELVE_CLIMB = climbOn('kilter', 1, 40, 'TWELVE0000000000000000000000BBBB');

// The drawer host's `resolveSwitchBoard` (#8510): where Switch to {board}
// goes. The rule has its own tests (`lib/boards/__tests__`); here it is the
// picker for the climb's board, named the way the real one names it, unless a
// case hands it one of the climber's boards.
const switchHarness = vi.hoisted(() => ({ owned: null as { board: UserBoard; name: string } | null }));
const resolveSwitchBoard = vi.fn((boardConfig?: BoardConfig): SwitchBoardTarget | null => {
  if (switchHarness.owned) {
    return { via: 'owned', ...switchHarness.owned };
  }
  return { via: 'picker', name: boardConfig ? formatRenderBoardLabel(boardConfig) : 'Kilter' };
});

const onOpenQueueForDrawer = vi.fn();
function drawerElement(onSwitchBoard?: (boardConfig?: unknown) => void) {
  return createElement(PlayDrawer, {
    presentation: 'pane' as const,
    boardConfig: TWELVE_BY_TWELVE,
    openTarget: null,
    onOpenQueue: onOpenQueueForDrawer,
    onSwitchBoard,
    resolveSwitchBoard,
  });
}

function renderDrawer(onSwitchBoard?: (boardConfig?: unknown) => void) {
  return render(drawerElement(onSwitchBoard));
}

/** Runs one of the action bar's handlers, as a tap on it would. */
function pressBar(prop: string) {
  const handler = recorded.actionBar.at(-1)?.[prop];
  if (typeof handler !== 'function') {
    throw new Error(`${prop} has no handler`);
  }
  act(() => {
    handler();
  });
}

function lastBoardProps(): Props {
  const props = recorded.board.at(-1);
  if (!props) {
    throw new Error('DeferredBoard never rendered');
  }
  return props;
}

const openingFrames = new Map<number, FrameRequestCallback>();
let nextOpeningFrame = 0;
function flushOpeningFrame() {
  const scheduled = [...openingFrames.values()];
  openingFrames.clear();
  act(() => scheduled.forEach((callback) => callback(0)));
}
function renderBeforeOpeningFrame(ui: Parameters<typeof renderInitial>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  }
  return renderInitial(ui, { wrapper: QueryWrapper });
}
function render(ui: Parameters<typeof renderInitial>[0]) {
  const rendered = renderBeforeOpeningFrame(ui);
  flushOpeningFrame();
  return rendered;
}

beforeEach(() => {
  quantumControl.driving = false;
  swipeToDrive.on = false;
  switchHarness.owned = null;
  clearOpeningLayoutCache();
  viewport.width = 390;
  viewport.height = 844;
  viewport.fontScale = 1;
  openingFrames.clear();
  nextOpeningFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    openingFrames.set(++nextOpeningFrame, callback);
    return nextOpeningFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => openingFrames.delete(handle));
  vi.clearAllMocks();
  Object.values(recorded).forEach((calls) => Array.isArray(calls) && calls.splice(0));
  Object.assign(recorded, { boardMounts: 0, boardUnmounts: 0, headerLayout: undefined, boardLayout: undefined });
  recorded.pinnedSheets.clear();
  Object.assign(playbackState, { isAnimatable: false, currentFrameString: '' });
  platform.OS = 'web';
  drawerSections.sections = { ...drawerSections.defaults };
  drawerSections.ready = true;
  Object.assign(queueState, { queue: [], currentClimbQueueItem: null, suggestionSource: null });
  bluetoothContext.value = null;
  const darkBulb = { lit: false, ledless: false, localConnected: false, pressAction: 'noop' };
  Object.assign(lightbulbState, { ...darkBulb, holderIsAuthoritative: false });
  Object.assign(crew, { shared: false, crew: null });
  const noGymBoard = { held: false, sessionBoardPath: '', boards: [], memberUserIds: new Set<string>(), target: null };
  Object.assign(crewGymBoard, noGymBoard);
  Object.assign(wallClimbState, { uuid: null, sentAt: null });
  boardSheet.props = [];
  navigation.state = { nextItem: null, prevItem: null, canNext: false, canPrevious: false };
  prefetchWalk.items = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('takeover identity for a sanitized saved board', () => {
  const unexpectedPresenceCall = () => {
    throw new Error('Button identity must not request presence');
  };
  const client: BoardPresenceClient = {
    subscribeNowPlaying: unexpectedPresenceCall,
    fetchRecentClimbs: unexpectedPresenceCall,
    fetchStats: unexpectedPresenceCall,
    reportClimb: unexpectedPresenceCall,
    resolveBoardForSerial: unexpectedPresenceCall,
  };

  it.each([
    ['exact verified UUID', 'gym-kilter', 7, true, TWELVE_CLIMB, 7],
    ['another UUID', 'other-board', 7, true, TWELVE_CLIMB, null],
    ['unidentified binding', null, 7, true, TWELVE_CLIMB, null],
    ['unbound presence', 'gym-kilter', null, true, TWELVE_CLIMB, null],
    ['denied presence', 'gym-kilter', 7, false, TWELVE_CLIMB, null],
    ['another rendered board', 'gym-kilter', 7, true, HOMEWALL_CLIMB, null],
  ] as const)(
    'uses %s without borrowing another board identity',
    (_label, boardUuid, boardId, allowed, climb, expected) => {
      queueState.currentClimbQueueItem = queueItem(climb, 'current-climb');
      render(
        createElement(
          BoardPresenceClientContext.Provider,
          {
            value: { boardId, boardUuid, client: allowed ? client : null },
          },
          drawerElement(),
        ),
      );
      expect(recorded.actionBar.at(-1)?.wallControlBoardId).toBe(expected);
    },
  );
});

describe('PlayDrawer relay board compatibility', () => {
  it('forwards the claimed dismiss gesture ref', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();

    expect(lastBoardProps().dismissRef).toBe(dismissGestureRef);
  });

  it.each([
    { climb: HOMEWALL_CLIMB, canRelay: false },
    { climb: TWELVE_CLIMB, canRelay: true },
  ])('allows relay=$canRelay for a preview on layout $climb.layoutId', ({ climb, canRelay }) => {
    const previewQueueItem = queueItem(climb, 'preview-item');
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb, options: { previewQueueItem }, nonce: 1 },
        onOpenQueue: vi.fn(),
        // No explicit mismatch flag or overlay callback: the climb determines fit.
      }),
    );

    const control = recorded.lightbulb.at(-1);
    expect(control?.canRelay).toBe(canRelay);
    act(() => control?.onRelayToHolder?.());
    if (canRelay) {
      expect(setCurrentClimb).toHaveBeenCalledWith(previewQueueItem, expect.anything());
    } else {
      expect(setCurrentClimb).not.toHaveBeenCalled();
    }
  });
});

describe('PlayDrawer opening layout', () => {
  it('keeps the interactive board mounted from the first commit through queue broadcasts and new targets', () => {
    const initialItem = queueItem(TWELVE_CLIMB, 'preview-twelve');
    const target = { climb: TWELVE_CLIMB, options: { previewQueueItem: initialItem }, nonce: 1 };
    const onOpenQueue = vi.fn();
    const element = (openTarget: typeof target) =>
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: TWELVE_BY_TWELVE,
        onOpenQueue,
        openTarget,
      });
    const view = renderBeforeOpeningFrame(element(target));
    const initialBoard = view.getByTestId('board');
    const firstBoardProps = recorded.board[0];
    expect(firstBoardProps).toMatchObject({
      open: true,
      currentFrames: TWELVE_CLIMB.frames,
      enabled: true,
      dismissRef: dismissGestureRef,
    });
    expect(firstBoardProps.onSwipeNext).toBeTypeOf('function');
    expect(firstBoardProps.onSwipePrevious).toBeTypeOf('function');
    expect(firstBoardProps.onResetZoomReady).toBeTypeOf('function');
    expect(firstBoardProps.pager).toBeTruthy();
    expect(firstBoardProps.boardRenderData).toBeTruthy();
    expect(recorded.boardMounts).toBe(1);
    expect(recorded.favoriteStatus).toHaveLength(0);

    flushOpeningFrame();
    expect(recorded.favoriteStatus.length).toBeGreaterThan(0);
    expect(view.getByTestId('board')).toBe(initialBoard);
    expect(lastBoardProps().pager).toBe(firstBoardProps.pager);

    queueState.queue = [queueItem(TWELVE_CLIMB, 'broadcast-twelve')];
    view.rerender(element(target));
    expect(lastBoardProps().pager).toBe(firstBoardProps.pager);
    expect(view.getByTestId('board')).toBe(initialBoard);

    const newClimb = { ...TWELVE_CLIMB, uuid: 'replacement-climb', frames: 'p1200r15' };
    const replacement = {
      climb: newClimb,
      options: { previewQueueItem: queueItem(newClimb, 'replacement-item') },
      nonce: 2,
    };
    view.rerender(element(replacement));
    expect(lastBoardProps().currentFrames).toBe(newClimb.frames);
    expect(lastBoardProps().pager).toBe(firstBoardProps.pager);
    expect(view.getByTestId('board')).toBe(initialBoard);
    expect(recorded.boardMounts).toBe(1);
    expect(recorded.boardUnmounts).toBe(0);
    expect(setCurrentClimb).not.toHaveBeenCalled();
    view.unmount();
    expect(recorded.boardUnmounts).toBe(1);
  });

  it.each(['viewport-first', 'headers-first'])('keeps the board mounted through layout callbacks (%s)', (order) => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const rendered = renderBeforeOpeningFrame(
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: TWELVE_BY_TWELVE,
        onOpenQueue: vi.fn(),
        openTarget: null,
      }),
    );
    const initialBoard = rendered.getByTestId('board');
    expect(lastBoardProps()).toMatchObject({ open: true, currentFrames: TWELVE_CLIMB.frames });
    expect(recorded.favoriteStatus).toHaveLength(0);
    flushOpeningFrame();
    expect(recorded.favoriteStatus.length).toBeGreaterThan(0);
    const viewportLayout = recorded.scroll.at(-1)?.onLayout as (event: LayoutChangeEvent) => void;
    const headerLayout = recorded.headerLayout;
    const logbookLayout = recorded.deferredSections.at(-1)?.onFirstSectionHeaderLayout as (height: number) => void;
    if (!headerLayout) {
      throw new Error('Title header is not measured');
    }
    const event = (height: number) =>
      ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }) as LayoutChangeEvent;
    const firstMeasurement =
      order === 'viewport-first' ? () => viewportLayout(event(844)) : () => headerLayout(event(70));
    const secondMeasurement =
      order === 'viewport-first' ? () => headerLayout(event(70)) : () => viewportLayout(event(844));

    act(firstMeasurement);
    expect(rendered.getByTestId('board')).toBe(initialBoard);
    act(() => logbookLayout(44));
    expect(rendered.getByTestId('board')).toBe(initialBoard);
    act(secondMeasurement);
    expect(rendered.getByTestId('board')).toBe(initialBoard);

    act(() => viewportLayout(event(600)));
    expect(rendered.getByTestId('board')).toBe(initialBoard);
    expect(recorded.scroll.at(-1)).toMatchObject({
      showsVerticalScrollIndicator: false,
      showsHorizontalScrollIndicator: false,
      nestedScrollEnabled: true,
    });
  });

  it('reuses measured board geometry on a matching open and invalidates it for font scale', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const first = renderDrawer();
    const boardLayout = recorded.boardLayout;
    if (!boardLayout) {
      throw new Error('Board viewport measurement callback is missing');
    }
    const layout = (width: number, height: number) =>
      ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } }) as LayoutChangeEvent;
    act(() => {
      (recorded.scroll.at(-1)?.onLayout as (event: LayoutChangeEvent) => void)(layout(390, 844));
      recorded.headerLayout?.(layout(390, 70));
      (recorded.deferredSections.at(-1)?.onFirstSectionHeaderLayout as (height: number) => void)(44);
      boardLayout(layout(390, 650));
    });
    first.unmount();
    const same = renderBeforeOpeningFrame(
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: TWELVE_BY_TWELVE,
        onOpenQueue: vi.fn(),
        openTarget: null,
      }),
    );
    expect(lastBoardProps().containerSize).toEqual({ width: 390, height: 650 });
    expect(lastBoardProps().restingHorizontalInset).toBe(16);
    expect(same.getByTestId('board')).toBeTruthy();
    same.unmount();
    viewport.fontScale = 1.2;
    const changed = renderBeforeOpeningFrame(
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: TWELVE_BY_TWELVE,
        onOpenQueue: vi.fn(),
        openTarget: null,
      }),
    );
    expect(lastBoardProps().containerSize).toBeUndefined();
    expect(changed.getByTestId('board')).toBeTruthy();
  });
});

describe('PlayDrawer uses the crew gym board only while a member holds it (#7181)', () => {
  function tapWallControl() {
    const handler = recorded.actionBar.at(-1)?.onWallControl;
    if (typeof handler !== 'function') {
      throw new Error('Wall control has no handler');
    }
    act(() => {
      handler();
    });
  }

  const HOMEWALL_BOARD = {
    uuid: '11111111-1111-4111-8111-111111111111',
    slug: 'crew-homewall',
    boardId: 7,
    boardType: 'kilter',
    layoutId: 8,
    sizeId: 17,
    setIds: '26,27',
    name: 'Gym Homewall',
  } as UserBoard;

  function prepareCrew(held: boolean, preview = false) {
    crew.shared = true;
    crewGymBoard.held = held;
    crewGymBoard.sessionBoardPath = '/b/crew-homewall/30';
    crewGymBoard.memberUserIds = new Set(['crew-holder']);
    crewGymBoard.boards = [HOMEWALL_BOARD];
    queueState.currentClimbQueueItem = queueItem(preview ? TWELVE_CLIMB : HOMEWALL_CLIMB, 'queue-current');
    return createElement(PlayDrawer, {
      presentation: 'pane',
      boardConfig: TWELVE_BY_TWELVE,
      reachableBoardKeys: new Set(['kilter:8']),
      openTarget: preview
        ? {
            climb: HOMEWALL_CLIMB,
            options: { previewQueueItem: queueItem(HOMEWALL_CLIMB, 'preview-homewall') },
            nonce: 1,
          }
        : null,
      onOpenQueue: vi.fn(),
    });
  }

  it('moves to another gym board while Quantum driving belongs to the old board', () => {
    quantumControl.driving = true;
    render(prepareCrew(false));
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      state: 'move_to_board',
      tapAction: 'move_to_board',
      driving: false,
    });
    expect(recorded.actionBar.at(-1)?.wallControl).not.toHaveProperty('layerColor');
    tapWallControl();
    expect(lightbulbState.moveToClimbBoard).toHaveBeenCalledWith('move_to_board', HOMEWALL_CLIMB);
    expect(quantumControl.stopDriving).not.toHaveBeenCalled();
  });

  it('keeps Put on the gym board available when the picker was cancelled', () => {
    render(prepareCrew(false));

    expect(crewGymBoard.target).toBe(HOMEWALL_BOARD);
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('move_to_board');
    tapWallControl();
    expect(lightbulbState.moveToClimbBoard).toHaveBeenCalledWith('move_to_board', HOMEWALL_CLIMB);
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
  });

  it('relays a foreign-board preview while Quantum driving belongs to this phone’s board', () => {
    quantumControl.driving = true;
    render(prepareCrew(true, true));
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      state: 'put_on_wall',
      tapAction: 'relay',
      holder: 'crew',
      driving: false,
    });
    expect(recorded.actionBar.at(-1)?.wallControl).not.toHaveProperty('layerColor');
    tapWallControl();
    expect(setCurrentClimb).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ uuid: HOMEWALL_CLIMB.uuid }) }),
      expect.anything(),
    );
    expect(quantumControl.stopDriving).not.toHaveBeenCalled();
    expect(lightbulbState.moveToClimbBoard).not.toHaveBeenCalled();
  });

  it('relays a preview through a confirmed crew holder instead of this phone’s bulb', () => {
    render(prepareCrew(true, true));

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('put_on_wall');
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ holder: 'crew', tapAction: 'relay' });
    expect(recorded.actionBar.at(-1)?.wallControlBoardId).toBe(HOMEWALL_BOARD.boardId);
    tapWallControl();
    expect(setCurrentClimb).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ uuid: HOMEWALL_CLIMB.uuid }) }),
      expect.anything(),
    );
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
    expect(lightbulbState.moveToClimbBoard).not.toHaveBeenCalled();
  });

  it('restores the move after the crew holder disconnects', () => {
    const player = prepareCrew(true);
    const rendered = render(player);
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('crew');

    rendered.rerender(prepareCrew(false));
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('move_to_board');
    tapWallControl();
    expect(lightbulbState.moveToClimbBoard).toHaveBeenCalledWith('move_to_board', HOMEWALL_CLIMB);
  });

  it('does not use a holder on a board the session no longer names', () => {
    const player = prepareCrew(true);
    crewGymBoard.sessionBoardPath = '/b/some-other-board/40';
    render(player);

    expect(crewGymBoard.target).toBeNull();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('move_to_board');
  });
});

// #8510: the opener can pin the climb's board (a logbook tick, a session or
// profile row). A climb on a board at this gym must read the same as one the
// player found on its own: Put on {board}. Only a board elsewhere says Switch
// to {board}, and nothing locks: the climb can still be logged, saved and queued.
describe('PlayDrawer opened on a board at this gym', () => {
  const GYM_HOMEWALL = {
    uuid: '22222222-2222-4222-8222-222222222222',
    slug: 'gym-homewall',
    boardId: 9,
    boardType: 'kilter',
    layoutId: 8,
    sizeId: 17,
    setIds: '26,27',
    name: 'Gym Homewall',
  } as UserBoard;
  // The board the logbook row pinned: the tick's own Homewall, at its angle. The
  // tick fits it (no holds to place), so only the opener says it is another
  // board: nothing here is discovered from the climb.
  const HOMEWALL_OVERRIDE = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 30 };
  const HOMEWALL_TICK = { ...climbOn('kilter', 8, 30, 'HOMEWALLTICK0000000000000000CCCC'), frames: '' } as Climb;

  function openFromLogbook(reachableBoardKeys: ReadonlySet<string>, onSwitchBoard = vi.fn()) {
    crewGymBoard.boards = [GYM_HOMEWALL];
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-current');
    return render(
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: HOMEWALL_OVERRIDE,
        boardMismatch: true,
        reachableBoardKeys,
        onSwitchBoard,
        resolveSwitchBoard,
        openTarget: {
          climb: HOMEWALL_TICK,
          options: { previewQueueItem: queueItem(HOMEWALL_TICK, 'preview-homewall') },
          nonce: 1,
        },
        onOpenQueue: vi.fn(),
      }),
    );
  }

  it('offers Put on {board}, not Switch to, for a tick on a board at this gym', () => {
    openFromLogbook(new Set(['kilter:8']));

    expect(lastBoardProps()).toMatchObject({ boardName: 'kilter', layoutId: 8, sizeId: 25 });

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('move_to_board');
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ gymBoardName: 'Kilter', switchBoard: null });
    // Nothing elsewhere, so nothing asks where a switch would go.
    expect(resolveSwitchBoard).not.toHaveBeenCalled();
    expect(recorded.topBar.at(-1)?.caption ?? null).not.toBe('playView.wallState.otherBoardClimbYoureOn');
  });

  // The opener pinned the board, but the board is here: the preview keeps its
  // commit bar, and a tap puts the climb up before the move lights it there.
  it('puts the preview up, then moves to the gym board, on one tap', () => {
    openFromLogbook(new Set(['kilter:8']));
    expect(recorded.actionBar.at(-1)?.commitButton).toBe('putOnWall');

    pressBar('onWallControl');
    expect(setCurrentClimb).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ uuid: HOMEWALL_TICK.uuid }) }),
      expect.anything(),
    );
    expect(lightbulbState.moveToClimbBoard).toHaveBeenCalledWith('move_to_board', HOMEWALL_TICK);
    expect(setCurrentClimb.mock.invocationCallOrder[0]).toBeLessThan(
      lightbulbState.moveToClimbBoard.mock.invocationCallOrder[0] ?? 0,
    );
  });

  // A crewmate holds that gym board: the tick goes up through them, as a climb
  // the player found there does (#7181). Never a button that does nothing.
  it('relays the tick through a crewmate holding that gym board', () => {
    crew.shared = true;
    crewGymBoard.held = true;
    crewGymBoard.sessionBoardPath = '/b/gym-homewall/30';
    crewGymBoard.memberUserIds = new Set(['crew-holder']);
    openFromLogbook(new Set(['kilter:8']));

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('put_on_wall');
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ holder: 'crew', tapAction: 'relay' });
    expect(recorded.actionBar.at(-1)?.wallControlBoardId).toBe(GYM_HOMEWALL.boardId);
    pressBar('onWallControl');
    expect(setCurrentClimb).toHaveBeenCalledWith(
      expect.objectContaining({ climb: expect.objectContaining({ uuid: HOMEWALL_TICK.uuid }) }),
      expect.anything(),
    );
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
    expect(lightbulbState.moveToClimbBoard).not.toHaveBeenCalled();
  });

  // The same rules as a climb the player found on another board: the connected
  // wall can't draw its holds, so nothing reaches it and the pill claims nothing.
  it('keeps the climb off the connected wall, as a discovered one is', () => {
    openFromLogbook(new Set(['kilter:8']));

    expect(recorded.playback.at(-1)).toMatchObject({ suppressWallWrites: true });
    expect(recorded.lightbulb.at(-1)?.canRelay).toBe(true);
  });

  // Only a board elsewhere names itself on Log and in the tick sheet: a board
  // at this gym keeps the sheet's own subtitle (#8510 review).
  it('names no board on Log or in the tick sheet for a board at this gym', () => {
    openFromLogbook(new Set(['kilter:8']));
    expect(recorded.actionBar.at(-1)?.tickBoardValue ?? null).toBeNull();

    pressBar('onTickPress');
    expect(recorded.logAscent.at(-1)).toMatchObject({ visible: true, climbUuid: HOMEWALL_TICK.uuid });
    expect(recorded.logAscent.at(-1)?.boardLabel ?? null).toBeNull();
  });

  // A spray wall at this gym is a Spraywall on Put on {board}, as on Switch to
  // {board} and in the caption: the catalogue's word, never English.
  it('names a spray wall at this gym in the climber’s language on Put on {board}', () => {
    const GYM_SPRAY = {
      ...GYM_HOMEWALL,
      uuid: '33333333-3333-4333-8333-333333333333',
      slug: 'gym-spray',
      boardId: 10,
      boardType: 'spray',
      layoutId: 901,
      sizeId: 1,
      setIds: '1',
      name: 'Back room',
    } as UserBoard;
    const SPRAY_OVERRIDE = { boardName: 'spray', layoutId: 901, sizeId: 1, setIds: '1', angle: 0 };
    const SPRAY_TICK = { ...climbOn('spray', 901, 0, 'SPRAYTICK00000000000000000000EEEE'), frames: '' } as Climb;
    crewGymBoard.boards = [GYM_SPRAY];
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-current');
    render(
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: SPRAY_OVERRIDE,
        boardMismatch: true,
        reachableBoardKeys: new Set(['spray:901']),
        onSwitchBoard: vi.fn(),
        resolveSwitchBoard,
        openTarget: {
          climb: SPRAY_TICK,
          options: { previewQueueItem: queueItem(SPRAY_TICK, 'preview-spray') },
          nonce: 1,
        },
        onOpenQueue: vi.fn(),
      }),
    );

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('move_to_board');
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ gymBoardName: 'mobile.boardDetail.spray.kind' });
  });

  it('switches to a logbook climb’s board while Quantum driving belongs to the old board', () => {
    quantumControl.driving = true;
    switchHarness.owned = { board: { uuid: 'home-homewall' } as UserBoard, name: 'Home Homewall' };
    const onSwitchBoard = vi.fn();
    openFromLogbook(new Set<string>(), onSwitchBoard);
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      state: 'switch_board',
      tapAction: 'switch_board',
      labelKey: 'switchToBoard',
      driving: false,
    });
    expect(recorded.actionBar.at(-1)?.wallControl).not.toHaveProperty('layerColor');
    pressBar('onWallControl');
    expect(onSwitchBoard).toHaveBeenCalledOnce();
    expect(quantumControl.stopDriving).not.toHaveBeenCalled();
    expect(setCurrentClimb).not.toHaveBeenCalled();
  });

  it('says Switch to {board} for a tick on a board in another building, and switches on a tap', () => {
    switchHarness.owned = { board: { uuid: 'home-homewall' } as UserBoard, name: 'Home Homewall' };
    const onSwitchBoard = vi.fn();
    openFromLogbook(new Set<string>(), onSwitchBoard);

    // The opener's board: the host reads its own override. A spray wall is
    // named in the climber's language.
    expect(resolveSwitchBoard).toHaveBeenCalledWith(undefined, { sprayKindLabel: 'mobile.boardDetail.spray.kind' });
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      labelKey: 'switchToBoard',
      tapAction: 'switch_board',
      switchBoard: { via: 'owned', name: 'Home Homewall', brand: 'Kilter' },
    });
    // Nothing to put up on a board elsewhere: no commit bar, no busy-wall question.
    expect(recorded.actionBar.at(-1)?.commitButton).toBeNull();

    pressBar('onWallControl');
    expect(onSwitchBoard).toHaveBeenCalledOnce();
    expect(onSwitchBoard).toHaveBeenCalledWith(undefined);
    expect(wallControlTapped).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'switch_board', action: 'switch_board', via: 'owned' }),
    );
    // The climb stays open, and nothing went up or moved.
    expect(setCurrentClimb).not.toHaveBeenCalled();
    expect(lightbulbState.moveToClimbBoard).not.toHaveBeenCalled();
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
  });
});

describe('PlayDrawer draws the climb on its own board (#5099)', () => {
  it('renders a carried-over Homewall climb on the Homewall, not on the selected 12x12', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    const board = lastBoardProps();
    // Layout 8 is the Homewall. Rendering it under layout 1's placements is the
    // bug: every hold id is dropped and the board comes out as a plain wash.
    expect(board.layoutId).toBe(8);
    expect(board.boardName).toBe('kilter');
    expect(board.sizeId).not.toBe(TWELVE_BY_TWELVE.sizeId);
    expect(board.currentFrames).toBe(HOMEWALL_CLIMB.frames);
  });

  it('says Switch to {board} for a carried-over climb, with no override in play', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    // `boardMismatch` is NOT passed: nobody set a board override — the drawer has
    // to notice the disagreement from the climb itself.
    renderDrawer(vi.fn());

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
    // Not the bare brand: "Switch to Kilter" reads as a no-op on a Kilter board,
    // and Homewall vs Original is the whole of #5099.
    // It knows the climber is on a Kilter already, so the label skips the brand.
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      switchBoard: { via: 'picker', name: 'Kilter Board Homewall', brand: 'Kilter', activeBrand: 'Kilter' },
    });
    expect(resolveSwitchBoard).toHaveBeenCalledWith(
      expect.objectContaining({ boardName: 'kilter', layoutId: 8 }),
      expect.anything(),
    );
    // The top bar names the climb's board (the short form: this harness's stage
    // label shares the line); the bar's Log names it to a screen reader.
    expect(recorded.topBar.at(-1)?.caption).toBe('playView.wallState.otherBoardClimb');
    expect(recorded.actionBar.at(-1)?.tickBoardValue).toBe('playView.wallState.otherBoardClimb');
    // Counted like any wall button that asks something.
    expect(wallControlShown).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'switch_board', climbUuid: HOMEWALL_CLIMB.uuid }),
    );
  });

  it('sends Switch to {board} to the CLIMB board, so the host has something to switch to', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    const onSwitchBoard = vi.fn();
    renderDrawer(onSwitchBoard);

    pressBar('onWallControl');

    // Without the board, the host reads its (empty) override, returns early, and
    // the wall button does nothing.
    expect(onSwitchBoard).toHaveBeenCalledTimes(1);
    expect(onSwitchBoard.mock.calls[0][0]).toMatchObject({ boardName: 'kilter', layoutId: 8, angle: 30 });
  });

  // #8510: nothing locks. The climb can be logged, saved, put in a playlist and
  // queued, and the angle pill moves the wall the climber is at. Only Fell /
  // Sent stays away: it would tick the climb up on a wall that isn't this one.
  it('leaves Log, the heart, the playlist row and Play next live for a climb on a board elsewhere', () => {
    const current = queueItem(TWELVE_CLIMB, 'queue-twelve');
    queueState.currentClimbQueueItem = current;
    queueState.queue = [current];
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb: HOMEWALL_CLIMB, nonce: 1 },
        onOpenQueue: vi.fn(),
        onSwitchBoard: vi.fn(),
        resolveSwitchBoard,
      }),
    );
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
    // No Fell / Sent (its gate, `shouldShowWorkoutOutcome`, has its own cases).
    expect(recorded.actionBar.at(-1)?.workoutOutcome ?? null).toBeNull();
    expect(recorded.actionBar.at(-1)?.commitButton).toBeNull();
    expect(typeof recorded.actionBar.at(-1)?.onOpenAngleSelector).toBe('function');

    pressBar('onTickPress');
    expect(recorded.logAscent.at(-1)).toMatchObject({
      visible: true,
      climbUuid: HOMEWALL_CLIMB.uuid,
      layoutId: 8,
      boardLabel: 'Kilter Board Homewall',
    });

    pressBar('onToggleFavorite');
    expect(toggleFavorite).toHaveBeenCalledOnce();

    const menuProps = recorded.actionsMenu.at(-1) ?? {};
    expect(menuProps).not.toHaveProperty('boardMismatch');
    const homewall = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 30 };
    act(() => (menuProps.onSelectPlaylist as (climb: Climb, boardConfig: unknown) => void)(HOMEWALL_CLIMB, homewall));
    expect(recorded.pinnedSheets.get('playlist')).toMatchObject({ visible: true, climb: HOMEWALL_CLIMB, layoutId: 8 });

    // Play next goes to the queue, whose cross-board prompt asks Add anyway /
    // Switch / Cancel, like any add from another board.
    expect(recorded.actionBar.at(-1)?.playNextDisabled).toBe(false);
    pressBar('onPlayNext');
    expect(playNext).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ climb: HOMEWALL_CLIMB }) }),
    );
  });

  it('draws nothing to switch for a signed-out reader', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: null,
        onOpenQueue: vi.fn(),
        onSwitchBoard: vi.fn(),
        resolveSwitchBoard,
        viewer: 'anonymous',
      }),
    );

    expect(recorded.actionBar.at(-1)?.wallControlState).not.toBe('switch_board');
    expect(resolveSwitchBoard).not.toHaveBeenCalled();
    expect(recorded.topBar.at(-1)?.caption ?? null).toBeNull();
  });

  it('leaves a climb from the selected board completely alone', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer(vi.fn());

    const board = lastBoardProps();
    expect(board.boardName).toBe(TWELVE_BY_TWELVE.boardName);
    expect(board.layoutId).toBe(TWELVE_BY_TWELVE.layoutId);
    expect(board.sizeId).toBe(TWELVE_BY_TWELVE.sizeId);
    expect(board.setIds).toBe(TWELVE_BY_TWELVE.setIds);
    // Nothing to switch to.
    expect(recorded.actionBar.at(-1)?.wallControlState).not.toBe('switch_board');
    expect(resolveSwitchBoard).not.toHaveBeenCalled();
  });

  it('draws a climb that needs a bigger wall on the bigger wall, with no switch prompt', () => {
    // Same board name and layout, one size up. There is no other board to
    // switch TO — the host matches owned boards by name + layout, so a prompt
    // here would "switch" to the board the climber is already on and never
    // clear. Playlist rows already render these without a prompt.
    queueState.currentClimbQueueItem = queueItem(
      { ...TWELVE_CLIMB, compatibleSizeIds: [10] } as unknown as Climb,
      'queue-upsized',
    );
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: SMALL_TWELVE_LAYOUT,
        openTarget: null,
        onOpenQueue: vi.fn(),
        onSwitchBoard: vi.fn(),
      }),
    );

    const board = lastBoardProps();
    expect(board.layoutId).toBe(1);
    expect(board.sizeId).toBe(10);
    expect(recorded.actionBar.at(-1)?.wallControlState).not.toBe('switch_board');
    // Same board, so the wall can still be driven.
    expect(recorded.playback.at(-1)?.suppressWallWrites).toBe(false);
  });

  it('uses the incoming Woods board for the swipe header while Kilter stays current', () => {
    const woods = {
      ...TWELVE_CLIMB,
      uuid: 'woods-peek',
      boardType: 'woods',
      layoutId: 1,
      frames: 'p0r4p1r3',
      compatibleSizeIds: [1],
      characteristics: [],
    };
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    navigation.state = { nextItem: queueItem(woods, 'queue-woods'), prevItem: null, canNext: true, canPrevious: false };
    renderDrawer(vi.fn());
    const header = recorded.headers.find((props) => (props.climb as Climb | null)?.uuid === 'woods-peek');
    expect(header).toMatchObject({ boardName: 'woods', layoutId: 1 });
  });

  // #6745: at the front of the header's stats line the stage pushed the sends
  // and stars off a phone. It lives in the top bar, which doesn't swipe, so it
  // names the climb on screen.
  it('puts the workout position of the climb on screen in the top bar', () => {
    const woods = { ...TWELVE_CLIMB, uuid: 'woods-peek', boardType: 'woods', layoutId: 1, characteristics: [] };
    const previous = { ...TWELVE_CLIMB, uuid: 'twelve-prev' };
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    navigation.state = {
      nextItem: queueItem(woods, 'queue-woods'),
      prevItem: queueItem(previous, 'queue-prev'),
      canNext: true,
      canPrevious: true,
    };
    renderDrawer(vi.fn());

    expect(recorded.topBar.at(-1)?.parts).toMatchObject({ name: 'stage:queue-twelve', count: '2 of 5' });
  });

  // The then-signposts: in a workout the stage label keeps the top bar, so
  // nothing new shows there, on the board or under the thumb, even on the last
  // Up next climb before the list picks up.
  it('shows no signposts in a workout', () => {
    const listClimb = { ...TWELVE_CLIMB, uuid: 'twelve-on-list' };
    const nextOnList = { ...TWELVE_CLIMB, uuid: 'twelve-next-on-list' };
    const onList = queueItem(listClimb, 'queue-on-list');
    const queued = queueItem(TWELVE_CLIMB, 'queue-twelve');
    queueState.queue = [onList, queued];
    queueState.currentClimbQueueItem = queued;
    queueState.suggestionSource = {
      playlistUuid: 'smart:projects',
      activatedClimbUuid: listClimb.uuid,
      boardKey: 'kilter:1',
      climbs: [listClimb, nextOnList],
      label: 'Projects',
      resume: { climbUuid: listClimb.uuid, queueItemUuid: onList.uuid },
    };
    navigation.state = {
      nextItem: queueItem(nextOnList, 'queue-next-on-list'),
      prevItem: onList,
      canNext: true,
      canPrevious: true,
      // The step back onto the list: the crossing.
      nextTrackResume: null,
    } as typeof navigation.state;
    renderDrawer(vi.fn());

    expect(recorded.topBar.at(-1)?.parts).toMatchObject({ name: 'stage:queue-twelve' });
    expect(recorded.topBar.at(-1)?.parts).not.toHaveProperty('thenTail');
    expect(recorded.topBar.at(-1)?.caption ?? null).toBeNull();
    const board = recorded.board.at(-1);
    expect(board?.accessibilityValueText).toBeUndefined();
    expect(board?.nextActionLabel).toBeUndefined();
    act(() => (board?.onSwipeNext as () => void)());
    expect(selectionHaptic).not.toHaveBeenCalled();
    expect(queueAnalytics.navigation).toHaveBeenCalledWith(
      expect.objectContaining({ walk: expect.objectContaining({ track: 'list', crossed: true }) }),
      expect.anything(),
    );
  });

  it('withholds a peek whose climb lives on another board', () => {
    // Swiping from a 12x12 climb toward a Homewall neighbour: the peek is drawn
    // over the 12x12 art, where the neighbour has no holds.
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    navigation.state = {
      nextItem: queueItem(HOMEWALL_CLIMB, 'queue-homewall'),
      prevItem: queueItem(TWELVE_CLIMB, 'queue-twelve-prev'),
      canNext: true,
      canPrevious: true,
    };
    renderDrawer(vi.fn());

    const board = lastBoardProps();
    expect(board.nextFrames).toBeNull();
    // The same-board neighbour still peeks — this must not blanket-disable peeks.
    expect(board.prevFrames).toBe(TWELVE_CLIMB.frames);
  });

  it('warms the upcoming boulders and leaves multi-frame routes alone', () => {
    const firstBoulder = { ...TWELVE_CLIMB, uuid: 'twelve-b1', frames: 'p1145r15p1146r13' };
    // A route: the drawer plays this one frame by frame once it is current, so
    // the flattened catalog string is not a key anything will ask for.
    const route = { ...TWELVE_CLIMB, uuid: 'twelve-route', frames: 'p1145r15,p1200r13' };
    const secondBoulder = { ...TWELVE_CLIMB, uuid: 'twelve-b2', frames: 'p1300r15' };
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    prefetchWalk.items = [
      queueItem(firstBoulder as Climb, 'queue-b1'),
      queueItem(route as Climb, 'queue-route'),
      queueItem(secondBoulder as Climb, 'queue-b2'),
    ];
    renderDrawer(vi.fn());

    expect(lastBoardProps().prefetchFrames).toEqual([firstBoulder.frames, secondBoulder.frames]);
  });

  it('warms nothing for a climb that lives on another board', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    prefetchWalk.items = [queueItem(HOMEWALL_CLIMB, 'queue-homewall')];
    renderDrawer(vi.fn());

    // Same rule as the peeks: a Homewall climb has no holds on the 12x12 art.
    expect(lastBoardProps().prefetchFrames).toEqual([]);
  });

  it('keeps the below-fold sections and the tick sheet on the climb board', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    // Logbook / beta / similar climbs are all per-board reads.
    expect(recorded.deferredSections.at(-1)?.layoutId).toBe(8);
    // The favourite heart is keyed on (board, climb, angle); keyed on the wrong
    // board it reads and writes another board's favourite.
    expect(recorded.favoriteStatus.at(-1)?.angle).toBe(30);

    act(() => {
      (recorded.actionBar.at(-1)?.onTickPress as () => void)();
    });

    expect(recorded.logAscent.at(-1)?.layoutId).toBe(8);
    expect(recorded.logAscent.at(-1)?.angle).toBe(30);
  });

  it('never lets a wrong-board climb reach the wall', () => {
    // Its hold ids address a different wall. The scrim hides the play button,
    // but a party peer's playback event starts the engine with no local tap —
    // so the suppression flag, not the UI, is what keeps the board dark.
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    expect(recorded.playback.at(-1)?.suppressWallWrites).toBe(true);
  });

  it('leaves wall writes armed for a climb that belongs to this board', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer(vi.fn());

    expect(recorded.playback.at(-1)?.suppressWallWrites).toBe(false);
  });

  it('draws, grades and ticks each previewed climb at its own angle, until one is picked', () => {
    const homewall = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 25 };
    const frames = `p${getPlaylistRenderBoardTarget(homewall).holdsData?.[0]?.id}r15`;
    const [low, steep] = [25, 50].map((angle) =>
      queueItem({ ...climbOn('kilter', 8, angle, `climb-at-${angle}`), frames }, `preview-${angle}`),
    );
    const openTarget = { climb: low.climb as Climb, options: { previewQueueItem: low }, nonce: 1 };
    const onAngleChange = vi.fn();
    const handlers = { presentation: 'pane' as const, onAngleChange, onOpenQueue: vi.fn() };
    const player = (boardConfig: BoardConfig, target: typeof openTarget | null = openTarget) =>
      createElement(PlayDrawer, { ...handlers, boardConfig, openTarget: target });
    navigation.state = { nextItem: steep, prevItem: low, canNext: true, canPrevious: true };
    // What a regrade at the first climb's angle would bring back.
    gradeRead.data = { ...steep.climb, angle: 25, difficulty: 'at 25' } as Climb;
    const view = render(player({ ...homewall, angleFollowsClimb: true }));
    const shows = (uuid: string, angle: number) => {
      pressBar('onTickPress');
      expect(recorded.logAscent.at(-1)).toMatchObject({ climbUuid: uuid, angle });
      expect(recorded.headers.findLast((header) => !header.peek)).toMatchObject({ angle });
      expect(recorded.actionBar.at(-1)?.currentAngle).toBe(angle);
    };
    const peeks = () => recorded.headers.filter((header) => header.peek).slice(-2);

    shows('climb-at-25', 25);
    expect(peeks().map((header) => header.angle)).toEqual([25, 50]);
    act(() => (lastBoardProps().onSwipeNext as () => void)());
    shows('climb-at-50', 50);
    expect(recorded.playback.at(-1)?.climb).toMatchObject({ angle: 50, difficulty: '7A' });
    // A similar climb was set at any angle; its strip was read for the 50 on screen.
    act(() => (recorded.deferredSections.at(-1)?.onSimilarClimbPress as (climb: unknown) => void)(HOMEWALL_CLIMB));
    shows(HOMEWALL_CLIMB.uuid, 50);
    act(() => (lastBoardProps().onSwipePrevious as () => void)());
    shows('climb-at-25', 25);
    act(() => (lastBoardProps().onSwipeNext as () => void)());
    pressBar('onOpenAngleSelector');
    // The host answers a picked angle with a board that no longer follows.
    act(() => (recorded.angleSheet.at(-1)?.onAngleChange as (angle: number) => void)(25));
    expect(onAngleChange).toHaveBeenCalledWith(25, expect.anything());
    view.rerender(player(homewall));
    shows('climb-at-50', 25);
    gradeRead.data = undefined;
    view.unmount();
    // A climb from the queue is no preview: it keeps the board's one angle.
    queueState.currentClimbQueueItem = steep;
    render(player({ ...homewall, angleFollowsClimb: true }, null));
    shows('climb-at-50', 25);
  });

  it('asks the angle sheet for no per-climb stats on a wrong-board climb', () => {
    // The sheet reads by-angle stats against the SELECTED board, where this
    // climb does not exist.
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    act(() => {
      (recorded.actionBar.at(-1)?.onOpenAngleSelector as () => void)();
    });

    expect(recorded.angleSheet.at(-1)?.climbUuid).toBeUndefined();
    // Still the selected board's angles — that is the wall the pill moves.
    expect(recorded.angleSheet.at(-1)?.currentAngle).toBe(TWELVE_BY_TWELVE.angle);
  });

  it('still shows the angle pill for the board the climber is standing at', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    // The pill changes the SELECTED board's angle — it must not offer to move a
    // wall the climber is not on.
    expect(recorded.actionBar.at(-1)?.currentAngle).toBe(TWELVE_BY_TWELVE.angle);
  });
});

describe('PlayDrawer configurable sections', () => {
  function hideEverySection() {
    drawerSections.sections = {
      activeHolds: false,
      logbook: false,
      climberLogs: false,
      setterNotes: false,
      betaVideos: false,
      boardseshGrade: false,
      community: false,
      similarClimbs: false,
    };
  }
  const layoutEvent = (height: number) =>
    ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }) as LayoutChangeEvent;
  it('hiding everything removes content and scroll without waiting for a nonexistent header', () => {
    hideEverySection();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.deferredSections).toHaveLength(0);
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(false);
    // The way back after Hide all: ⋯ → View options.
    const openViewOptions = recorded.actionsMenu.at(-1)?.onOpenViewOptions as () => void;
    act(openViewOptions);
    expect(recorded.sectionsSheet.at(-1)?.visible).toBe(true);
    const viewportLayout = recorded.scroll.at(-1)?.onLayout as (event: LayoutChangeEvent) => void;
    const headerLayout = recorded.headerLayout;
    if (!headerLayout) {
      throw new Error('Title header is not measured');
    }
    act(() => {
      viewportLayout(layoutEvent(568));
      headerLayout(layoutEvent(70));
    });
    expect(lastBoardProps().open).toBe(true);
    expect(recorded.firstScreen.at(-1)?.height).toBe(568);
  });
  it('can restore a first enabled header and scrolling after hiding everything', () => {
    hideEverySection();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const rendered = renderDrawer();
    drawerSections.sections = { ...drawerSections.sections, betaVideos: true };
    rendered.rerender(
      createElement(PlayDrawer, { boardConfig: TWELVE_BY_TWELVE, onOpenQueue: vi.fn(), openTarget: null }),
    );
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(true);
    expect(recorded.deferredSections.at(-1)?.sections).toEqual(drawerSections.sections);
    expect(recorded.firstScreen.at(-1)?.height).toBeLessThan(844);
  });
  it('remeasures the newly selected first header and opens its content on explicit expand', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const rendered = renderDrawer();
    const viewportLayout = recorded.scroll.at(-1)?.onLayout as (event: LayoutChangeEvent) => void;
    const headerLayout = recorded.headerLayout;
    const logbookHeaderLayout = recorded.deferredSections.at(-1)?.onFirstSectionHeaderLayout as (
      height: number,
    ) => void;
    if (!headerLayout) {
      throw new Error('Title header is not measured');
    }
    act(() => {
      viewportLayout(layoutEvent(844));
      headerLayout(layoutEvent(70));
      logbookHeaderLayout(70);
    });
    expect(lastBoardProps().open).toBe(true);
    expect(recorded.firstScreen.at(-1)?.height).toBe(754);
    hideEverySection();
    drawerSections.sections = { ...drawerSections.sections, betaVideos: true };
    rendered.rerender(
      createElement(PlayDrawer, { boardConfig: TWELVE_BY_TWELVE, onOpenQueue: vi.fn(), openTarget: null }),
    );
    expect(lastBoardProps().open).toBe(true);
    const betaHeaderLayout = recorded.deferredSections.at(-1)?.onFirstSectionHeaderLayout as (height: number) => void;
    act(() => betaHeaderLayout(60));
    expect(lastBoardProps().open).toBe(true);
    expect(recorded.firstScreen.at(-1)?.height).toBe(764);
    const expandFirst = recorded.deferredSections.at(-1)?.onFirstSectionToggle as (expanded: boolean) => void;
    act(() => expandFirst(true));
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(true);
  });
  it('opens a lone deferred section on deliberate scroll intent before any offset exists', () => {
    hideEverySection();
    drawerSections.sections = { ...drawerSections.sections, betaVideos: true };
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(false);
    const onScrollIntent = recorded.scrollGate.at(-1)?.onScrollIntent as () => void;
    act(onScrollIntent);
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(true);
  });
  it('opens a lone deferred section when a native drag begins, before its first offset', () => {
    hideEverySection();
    drawerSections.sections = { ...drawerSections.sections, betaVideos: true };
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(false);
    expect(recorded.scroll.at(-1)?.contentContainerStyle).toHaveProperty('minHeight', 845);
    const beginDrag = recorded.scroll.at(-1)?.onScrollBeginDrag as () => void;
    act(beginDrag);
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(true);
    expect(recorded.scroll.at(-1)?.contentContainerStyle).toHaveProperty('minHeight', undefined);
  });
  it('gives initial overflow and removes it after scrolling or hiding everything', () => {
    hideEverySection();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const rendered = renderDrawer();
    expect(recorded.scroll.at(-1)?.contentContainerStyle).not.toHaveProperty('minHeight', 845);
    const ignoredIntent = recorded.scrollGate.at(-1)?.onScrollIntent as () => void;
    act(ignoredIntent);
    drawerSections.sections = { ...drawerSections.sections, betaVideos: true };
    rendered.rerender(
      createElement(PlayDrawer, { boardConfig: TWELVE_BY_TWELVE, onOpenQueue: vi.fn(), openTarget: null }),
    );
    const viewportLayout = recorded.scroll.at(-1)?.onLayout as (event: LayoutChangeEvent) => void;
    act(() => viewportLayout(layoutEvent(844)));
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(false);
    expect(recorded.scroll.at(-1)?.contentContainerStyle).toHaveProperty('minHeight', 845);
    const onScroll = recorded.scroll.at(-1)?.onScroll as (event: {
      nativeEvent: { contentOffset: { y: number } };
    }) => void;
    act(() => onScroll({ nativeEvent: { contentOffset: { y: 1 } } }));
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(true);
    expect(recorded.scroll.at(-1)?.contentContainerStyle).toHaveProperty('minHeight', undefined);
  });
  it('mounts the board while preference hydration still withholds sections', () => {
    drawerSections.ready = false;
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.deferredSections).toHaveLength(0);
    expect(lastBoardProps()).toMatchObject({ open: true, currentFrames: TWELVE_CLIMB.frames });
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(false);
  });

  // ⋯ → View options opens the sections sheet mounted in the player, which
  // presents above `/play`; a root-level sheet would land under it.
  it("opens View options from ⋯ through the player's own sections sheet", () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.sectionsSheet).toHaveLength(0);

    const openViewOptions = recorded.actionsMenu.at(-1)?.onOpenViewOptions as () => void;
    act(openViewOptions);
    expect(recorded.sectionsSheet.at(-1)?.visible).toBe(true);
  });

  // The eye is gone from the bar; with every section hidden, ⋯ is still there.
  it('keeps ⋯ when every section is switched off, and hands the bar no eye', () => {
    hideEverySection();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionsMenu.at(-1)).toBeDefined();
    expect(recorded.actionBar.at(-1)).not.toHaveProperty('onEditSections');
    expect(recorded.actionBar.at(-1)).not.toHaveProperty('onOpenActions');
  });
});

describe('PlayDrawer active holds section', () => {
  // A MoonBoard 2024 climb: Active holds is MoonBoard only.
  const MOON_CLIMB = {
    ...climbOn('moonboard', 3, 40, 'MOON00000000000000000000000DDDD'),
    frames: 'p49r42p90r43p196r44',
  };
  function showOnlyActiveHolds() {
    drawerSections.sections = {
      activeHolds: true,
      logbook: false,
      climberLogs: false,
      setterNotes: false,
      betaVideos: false,
      boardseshGrade: false,
      community: false,
      similarClimbs: false,
    };
  }
  function lastSectionsClimb(): unknown {
    const props = recorded.deferredSections.at(-1);
    if (!props) {
      throw new Error('DeferredSections never rendered');
    }
    return props.climb;
  }
  function rerenderDrawer(rendered: ReturnType<typeof renderDrawer>) {
    rendered.rerender(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: null,
        onOpenQueue: vi.fn(),
      }),
    );
  }

  it('is the peek on its own on a MoonBoard climb, so the drawer scrolls to it', () => {
    showOnlyActiveHolds();
    queueState.currentClimbQueueItem = queueItem(MOON_CLIMB, 'queue-moon');
    renderDrawer();
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(true);
    expect(recorded.deferredSections.at(-1)).toMatchObject({ boardName: 'moonboard', layoutId: 3 });
    expect(lastSectionsClimb()).toBe(MOON_CLIMB);
    // A static climb: no playback frame, so Active holds reads the climb's frames.
    expect(recorded.playbackFrames.at(-1)).toBeNull();
  });

  it('lists its switch in View options on a MoonBoard climb, even with another board active', () => {
    queueState.currentClimbQueueItem = queueItem(MOON_CLIMB, 'queue-moon');
    renderDrawer();
    const openViewOptions = recorded.actionsMenu.at(-1)?.onOpenViewOptions as () => void;
    act(openViewOptions);
    expect(recorded.sectionsSheet.at(-1)).toMatchObject({ visible: true, listsActiveHolds: true });
  });

  it('leaves its switch out of View options on another board', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    const openViewOptions = recorded.actionsMenu.at(-1)?.onOpenViewOptions as () => void;
    act(openViewOptions);
    expect(recorded.sectionsSheet.at(-1)).toMatchObject({ visible: true, listsActiveHolds: false });
  });

  it('never shows on another board, switched on or not: the drawer has nothing to scroll to', () => {
    showOnlyActiveHolds();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.deferredSections).toHaveLength(0);
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(false);
  });

  it('follows the board to the next climb', () => {
    showOnlyActiveHolds();
    queueState.currentClimbQueueItem = queueItem(MOON_CLIMB, 'queue-moon');
    const rendered = renderDrawer();
    const nextClimb = { ...MOON_CLIMB, uuid: 'NEXTMOON000000000000000000EEEE', frames: 'p5r42p100r44' };
    queueState.currentClimbQueueItem = queueItem(nextClimb, 'queue-next');
    rerenderDrawer(rendered);
    expect(lastSectionsClimb()).toBe(nextClimb);
  });

  it("hands Active holds the playback frame the board paints by context, keeping the sections' props", () => {
    showOnlyActiveHolds();
    playbackState.isAnimatable = true;
    playbackState.currentFrameString = 'p49r42';
    queueState.currentClimbQueueItem = queueItem(MOON_CLIMB, 'queue-moon');
    const rendered = renderDrawer();
    expect(lastBoardProps().currentFrameOverride).toBe('p49r42');
    expect(recorded.playbackFrames.at(-1)).toBe('p49r42');
    const before = recorded.deferredSections.at(-1) ?? {};
    playbackState.currentFrameString = 'p90r43';
    rerenderDrawer(rendered);
    expect(recorded.playbackFrames.at(-1)).toBe('p90r43');
    const after = recorded.deferredSections.at(-1) ?? {};
    // No prop carries the frame, so the memoised sections skip a playback tick.
    expect(Object.values(after)).not.toContain('p90r43');
    expect(after.climb).toBe(before.climb);
    expect(after.sections).toBe(before.sections);
  });

  it('provides no playback frame while Active holds is off, so a tick changes nothing for nobody', () => {
    playbackState.isAnimatable = true;
    playbackState.currentFrameString = 'p49r42';
    queueState.currentClimbQueueItem = queueItem(MOON_CLIMB, 'queue-moon');
    renderDrawer();
    expect(lastBoardProps().currentFrameOverride).toBe('p49r42');
    expect(recorded.playbackFrames.at(-1)).toBeNull();
  });
});

describe('PlayDrawer ⋯ menu', () => {
  // #5099: a climb from another board is queued, shared and reported against ITS
  // board. #8510: every row stays live; nothing in ⋯ waits on a switch.
  it('builds ⋯ on the board the climb is drawn on, with nothing gated', () => {
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    renderDrawer(vi.fn());

    const menuProps = recorded.actionsMenu.at(-1);
    expect(menuProps?.climb).toBe(HOMEWALL_CLIMB);
    expect(menuProps?.boardConfig).toMatchObject({ boardName: 'kilter', layoutId: 8, angle: 30 });
    expect(menuProps).not.toHaveProperty('boardMismatch');
  });

  it('offers Change angle in ⋯ only where the bar would show the angle pill', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const adjustable = renderDrawer();
    expect(typeof recorded.actionsMenu.at(-1)?.onOpenAngle).toBe('function');
    adjustable.unmount();
    recorded.actionsMenu = [];
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: null,
        onOpenQueue: vi.fn(),
        isAngleAdjustable: false,
      }),
    );
    expect(recorded.actionsMenu.at(-1)).toBeDefined();
    expect(recorded.actionsMenu.at(-1)?.onOpenAngle).toBeUndefined();
  });

  it('builds ⋯ on the climber own board for a climb from it', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();

    expect(recorded.actionsMenu.at(-1)?.boardConfig).toMatchObject({ boardName: 'kilter', layoutId: 1 });
  });

  it('keeps the pinned tick orientation when a matching current UUID belongs to another board', () => {
    queueState.currentClimbQueueItem = queueItem(
      { ...TWELVE_CLIMB, uuid: HOMEWALL_CLIMB.uuid, mirrored: true },
      'current-slot',
    );
    renderDrawer();
    const openTick = recorded.actionsMenu.at(-1)?.onTick as (climb: Climb, boardConfig: unknown) => void;
    const targetBoard = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 30 };
    act(() => openTick({ ...HOMEWALL_CLIMB, mirrored: false }, targetBoard));
    expect(recorded.logAscent.at(-1)).toMatchObject({ climbUuid: HOMEWALL_CLIMB.uuid, layoutId: 8, isMirror: false });
  });

  // Each sheet row opens the player's OWN sheet, pinned to the climb ⋯ was opened
  // for. A root opener presents under `/play` and flashes closed (#3505, #3294).
  it("opens each of ⋯'s sheets in the player, pinned to the climb and board it was opened for", () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    type PinnedOpener = (climb: Climb, boardConfig: unknown) => void;
    const menuProps = recorded.actionsMenu.at(-1) ?? {};
    // Pinned to the Homewall climb while the Twelve climb is on screen, so a
    // sheet that read the displayed climb instead would show up here.
    const pinnedBoard = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 30 };
    const openTick = menuProps.onTick as PinnedOpener;
    const openBeta = menuProps.onAddBetaVideo as PinnedOpener;
    const openReport = menuProps.onReportClimb as PinnedOpener;
    const openPlaylist = menuProps.onSelectPlaylist as PinnedOpener;

    act(() => openTick(HOMEWALL_CLIMB, pinnedBoard));
    expect(recorded.logAscent.at(-1)).toMatchObject({ visible: true, climbUuid: HOMEWALL_CLIMB.uuid, layoutId: 8 });
    act(() => openBeta(HOMEWALL_CLIMB, pinnedBoard));
    expect(recorded.pinnedSheets.get('beta')).toMatchObject({ visible: true, climb: HOMEWALL_CLIMB, layoutId: 8 });
    act(() => openReport(HOMEWALL_CLIMB, pinnedBoard));
    expect(recorded.pinnedSheets.get('report')).toMatchObject({ visible: true, climb: HOMEWALL_CLIMB, layoutId: 8 });
    act(() => openPlaylist(HOMEWALL_CLIMB, pinnedBoard));
    expect(recorded.pinnedSheets.get('playlist')).toMatchObject({
      visible: true,
      climb: HOMEWALL_CLIMB,
      layoutId: 8,
      angle: 30,
    });
  });

  // The menu flips the bar heart, so the two can never disagree.
  it("hands ⋯ the bar heart's favourite state and toggle", () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionsMenu.at(-1)?.isFavorited).toBe(recorded.actionBar.at(-1)?.isFavorited);
    expect(typeof recorded.actionsMenu.at(-1)?.onToggleFavorite).toBe('function');
  });

  // The four-action default exposes the heart and Share alongside Mirror and
  // Queue. Angle stays available from the overflow menu on a mirroring board.
  it('tells ⋯ which bar buttons are put away', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.previousNext).toBe(false);
    // The adjustable board keeps its own navigation, independent of arrows.
    expect(lastBoardProps().onSwipeNext).toBeTypeOf('function');
    expect(lastBoardProps().onSwipePrevious).toBeTypeOf('function');
    expect(recorded.actionsMenu.at(-1)?.hidden).toMatchObject({
      favorite: false,
      share: false,
      queue: false,
      mirror: false,
      angle: true,
    });
  });

  it('queues the displayed preview slot next without changing the active climb', () => {
    const current = queueItem({ ...TWELVE_CLIMB, uuid: 'current-other' }, 'current-slot');
    const previewQueueItem = queueItem(TWELVE_CLIMB, 'preview-slot');
    queueState.currentClimbQueueItem = current;
    queueState.queue = [current, previewQueueItem];
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb: TWELVE_CLIMB, options: { previewQueueItem }, nonce: 1 },
        onOpenQueue: vi.fn(),
      }),
    );
    expect(recorded.actionBar.at(-1)?.playNextDisabled).toBe(false);
    const onPlayNext = recorded.actionBar.at(-1)?.onPlayNext;
    if (typeof onPlayNext !== 'function') {
      throw new Error('Play next handler missing');
    }
    act(() => onPlayNext());
    expect(playNext).toHaveBeenCalledWith({
      item: expect.objectContaining({ climb: TWELVE_CLIMB }),
      queueItemUuid: 'preview-slot',
    });
    expect(setCurrentClimb).not.toHaveBeenCalled();
  });

  it('keeps Play next disabled and guards its handler for the active climb', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'current-slot');
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.playNextDisabled).toBe(true);
    const onPlayNext = recorded.actionBar.at(-1)?.onPlayNext;
    if (typeof onPlayNext !== 'function') {
      throw new Error('Play next handler missing');
    }
    act(() => onPlayNext());
    expect(playNext).not.toHaveBeenCalled();
  });

  it('hands ⋯ a button the climber switched off, and the bar the same buttons', () => {
    onTestFinished(() => resetAllSettings());
    setSetting('playerButtonsV4', {
      version: 1,
      order: ['mirror', 'favorite', 'queue', 'share', 'angle'],
      visible: { queue: false },
    });
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionsMenu.at(-1)?.hidden).toMatchObject({ queue: true, mirror: false });
    expect(recorded.actionBar.at(-1)?.buttons).toMatchObject({ visible: { queue: false } });
    // Mirror and the angle sheet from ⋯ run the bar's own handlers.
    expect(recorded.actionsMenu.at(-1)?.onToggleMirror).toBe(recorded.actionBar.at(-1)?.onMirror);
    expect(recorded.actionsMenu.at(-1)?.onOpenAngle).toBe(recorded.actionBar.at(-1)?.onOpenAngleSelector);
  });
});

describe('PlayDrawer controls position (#6229)', () => {
  afterEach(() => resetAllSettings());
  const follows = (first: Element, second: Element) =>
    (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

  it('draws the controls under the board by default, with the hairline facing it', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const screen = renderDrawer();
    expect(follows(screen.getByTestId('board'), screen.getByTestId('action-bar'))).toBe(true);
    expect(recorded.actionBar.at(-1)?.edge).toBe('top');
  });

  it('moves the whole controls block above the board for a climb on a board elsewhere too', () => {
    setSetting('playerButtonsPosition', 'above');
    queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
    const screen = renderDrawer(vi.fn());

    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
    expect(follows(screen.getByTestId('action-bar'), screen.getByTestId('board'))).toBe(true);
    expect(recorded.actionBar.at(-1)?.edge).toBe('bottom');
  });

  // #8510: Switch to {board} is the wall button, in its own row. There is no
  // card over the controls any more, so the region keeps its own height, sits
  // over nothing, and hides nothing from a screen reader.
  it.each(['below', 'above'] as const)(
    'keeps the controls their own height and reachable for a climb on a board elsewhere, %s the board',
    (position) => {
      setSetting('playerButtonsPosition', position);
      queueState.currentClimbQueueItem = queueItem(HOMEWALL_CLIMB, 'queue-homewall');
      const screen = renderDrawer(vi.fn());
      const region = screen.getByTestId('play-drawer-controls-region');

      expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
      expect(region.getAttribute('data-min-height')).toBeNull();
      expect(region.getAttribute('data-z-index')).toBeNull();
      expect(screen.getByTestId('action-bar').closest('[data-a11y-hidden]')).toBeNull();
    },
  );

  it('follows a position change while the player is open', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const screen = renderDrawer();
    act(() => setSetting('playerButtonsPosition', 'above'));
    expect(follows(screen.getByTestId('action-bar'), screen.getByTestId('board'))).toBe(true);
  });
});

// #4979 (docs/product/current-climb-outside-queue.md, section 6, decision 9): the board
// connected but the hold kept the current climb dark. The wall button reads it
// as dark and re-lights it, and the player says when the climb was last on the
// wall, so the dark board doesn't read as a Bluetooth failure.
describe('PlayDrawer stale-climb hold', () => {
  const LAST_ON_WALL_AT = Date.parse('2026-10-20T08:00:00.000Z');

  function connectedBluetooth(staleCurrentHold: { queueItemUuid: string; lastCurrentChangeAt: number } | null) {
    return {
      isConnected: true,
      staleCurrentHold,
      reassertWall: vi.fn(),
      armUndoWallChangeToast: vi.fn(),
      sendFramesToBoard: vi.fn(async () => true),
      wallHeldByOtherUser: false,
    };
  }

  it('reads the held current climb as dark, re-lights it on a tap, with no last-on-the-wall line', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = connectedBluetooth({ queueItemUuid: 'queue-twelve', lastCurrentChangeAt: LAST_ON_WALL_AT });
    bluetoothContext.value = bluetooth;
    lightbulbState.localConnected = true;
    lightbulbState.pressAction = 'disconnect';
    lightbulbState.lit = true;
    const screen = renderDrawer();

    const actionBar = recorded.actionBar.at(-1);
    expect(actionBar?.commitButton).toBeNull();
    expect(actionBar?.wallControlState).toBe('dark');
    expect(screen.queryByTestId('play-drawer-last-on-wall')).toBeNull();

    const onWallControl = actionBar?.onWallControl;
    if (typeof onWallControl !== 'function') {
      throw new Error('The wall button has no handler');
    }
    act(() => {
      onWallControl();
    });
    expect(bluetooth.armUndoWallChangeToast).toHaveBeenCalledTimes(1);
    expect(bluetooth.reassertWall).toHaveBeenCalledTimes(1);
    expect(setCurrentClimb).not.toHaveBeenCalled();
  });

  // Decision A: only the automatic send on connect is held. A pick of the held
  // climb from a list lights it; the accessory bar reopening it does not, and a
  // queue-sheet tap leaves it to the clock its own setCurrentClimb restarted.
  it.each([
    { label: 'a list pick', options: undefined, lights: true },
    { label: 'an accessory bar reopen', options: { reopensCurrent: true }, lights: false },
    { label: 'a queue-sheet tap', options: { committedExternally: true }, lights: false },
  ])('$label of the held climb lights=$lights', ({ options, lights }) => {
    driveTheWall();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = connectedBluetooth({ queueItemUuid: 'queue-twelve', lastCurrentChangeAt: LAST_ON_WALL_AT });
    bluetoothContext.value = bluetooth;
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb: TWELVE_CLIMB, options, nonce: 1 },
        onOpenQueue: vi.fn(),
      }),
    );
    expect(bluetooth.reassertWall).toHaveBeenCalledTimes(lights ? 1 : 0);
    expect(bluetooth.armUndoWallChangeToast).toHaveBeenCalledTimes(lights ? 1 : 0);
    expect(setCurrentClimb).not.toHaveBeenCalled();
  });

  it('reads lit for a hold that names another climb, or with no hold at all (the kill switch)', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = connectedBluetooth({ queueItemUuid: 'queue-other', lastCurrentChangeAt: LAST_ON_WALL_AT });
    const otherClimb = renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).not.toBe('dark');
    expect(recorded.actionBar.at(-1)?.commitButton).toBeNull();
    otherClimb.unmount();

    bluetoothContext.value = connectedBluetooth(null);
    const killed = renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).not.toBe('dark');
    expect(recorded.actionBar.at(-1)?.commitButton).toBeNull();
  });
});

describe('PlayDrawer in tabletop (iPhone Duo half open, upright)', () => {
  beforeEach(() => {
    resetHingeStatusForTests();
    platform.OS = 'ios';
    viewport.width = 669;
    viewport.height = 951;
  });
  afterEach(() => resetHingeStatusForTests());

  function renderRoute() {
    return render(createElement(PlayDrawer, { boardConfig: TWELVE_BY_TWELVE, openTarget: null, onOpenQueue: vi.fn() }));
  }

  it('ends the first screen at the fold and moves the controls just below it', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    const rendered = renderRoute();
    expect(recorded.firstScreen.at(-1)?.height).toBe(464);
    const belowFold = rendered.getByTestId('play-drawer-tabletop-controls');
    expect(belowFold.querySelector('[data-testid="play-drawer-controls-region"]')).not.toBeNull();
  });

  it('puts the controls back under the board when the Duo opens flat', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    const rendered = renderRoute();
    act(() => publishHingeStatus('fullyOpen'));
    expect(rendered.queryByTestId('play-drawer-tabletop-controls')).toBeNull();
    expect(rendered.getByTestId('play-drawer-controls-region')).not.toBeNull();
    expect(recorded.firstScreen.at(-1)?.height).not.toBe(464);
  });

  it('keeps the controls below the fold when the View options put them above the board', () => {
    setSetting('playerButtonsPosition', 'above');
    onTestFinished(() => resetAllSettings());
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    const rendered = renderRoute();
    const belowFold = rendered.getByTestId('play-drawer-tabletop-controls');
    expect(belowFold.querySelector('[data-testid="action-bar"]')).not.toBeNull();
    expect(recorded.actionBar.at(-1)?.edge).toBe('top');
  });

  it('loads the section bodies on open, since they start inside the viewport', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    renderRoute();
    expect(recorded.deferredSections.at(-1)?.contentEnabled).toBe(true);
  });

  it('still scrolls with every section hidden, so tall controls stay reachable', () => {
    drawerSections.sections = Object.fromEntries(
      Object.keys(drawerSections.defaults).map((id) => [id, false]),
    ) as typeof drawerSections.sections;
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    renderRoute();
    expect(recorded.scroll.at(-1)?.scrollEnabled).toBe(true);
  });

  it('leaves the persistent pane alone', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    act(() => publishHingeStatus('partiallyOpen'));
    const rendered = renderDrawer();
    expect(rendered.queryByTestId('play-drawer-tabletop-controls')).toBeNull();
  });
});

// #6940: which control asked for the step decides `method`; the selection
// controller's own suite pins the moved / preview split.
describe('PlayDrawer queue analytics', () => {
  function arrangeNeighbours() {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    navigation.state = {
      nextItem: queueItem({ ...TWELVE_CLIMB, uuid: 'twelve-next' }, 'queue-next'),
      prevItem: queueItem({ ...TWELVE_CLIMB, uuid: 'twelve-prev' }, 'queue-prev'),
      canNext: true,
      canPrevious: true,
    };
  }
  const solo = { surface: 'player', inSharedSession: false, boardType: 'kilter', layoutId: 1 };
  function press(props: Props | undefined, handler: string) {
    const onPress = props?.[handler];
    if (typeof onPress !== 'function') {
      throw new Error(`${handler} was not handed over`);
    }
    act(() => {
      onPress();
    });
  }

  it('reports the action bar ⏮ ⏭ as button steps, once each', () => {
    setSetting('playerPreviousNext', true);
    onTestFinished(() => resetAllSettings());
    driveTheWall();
    arrangeNeighbours();
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.previousNext).toBe(true);
    press(recorded.actionBar.at(-1), 'onPrevClick');
    press(recorded.actionBar.at(-1), 'onNextClick');
    expect(queueAnalytics.navigation.mock.calls).toEqual([
      [
        expect.objectContaining({ ...solo, direction: 'previous', method: 'button', outcome: 'moved' }),
        expect.objectContaining({ player_layout_version: 3, player_previous_next: true }),
      ],
      [
        expect.objectContaining({ ...solo, direction: 'next', method: 'button', outcome: 'moved' }),
        expect.objectContaining({ player_layout_version: 3, player_previous_next: true }),
      ],
    ]);
  });

  it('reports a board swipe as a swipe step', () => {
    driveTheWall();
    arrangeNeighbours();
    renderDrawer();
    const pager = lastBoardProps().pager as { requestStep: (direction: 1 | -1, step: number) => void };
    act(() => pager.requestStep(-1, 1));
    expect(queueAnalytics.navigation).toHaveBeenCalledOnce();
    expect(queueAnalytics.navigation).toHaveBeenCalledWith(
      expect.objectContaining({ ...solo, direction: 'previous', method: 'swipe', outcome: 'moved' }),
      expect.objectContaining({ player_layout_version: 3, player_previous_next: false }),
    );
  });

  it.each([
    [1, 'next'],
    [-1, 'previous'],
  ] as const)('says when a board swipe toward %s went before the climb had painted', async (step, direction) => {
    driveTheWall();
    arrangeNeighbours();
    renderDrawer();
    const pager = lastBoardProps().pager as SwipePager;
    const artWait = { artState: 'loading' as const, waitedMs: 700 };
    await act(async () => {
      pager.noteStepArtWait(1, artWait);
      pager.requestStep(step, 1);
    });
    expect(queueAnalytics.navigation).toHaveBeenCalledOnce();
    expect(queueAnalytics.navigation).toHaveBeenCalledWith(
      expect.objectContaining({ ...solo, direction, method: 'swipe', outcome: 'moved', artWait }),
      expect.anything(),
    );
  });

  it("counts the board's screen-reader adjust action as the swipe it stands in for", () => {
    arrangeNeighbours();
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.previousNext).toBe(false);
    press(lastBoardProps(), 'onSwipeNext');
    expect(queueAnalytics.navigation).toHaveBeenCalledWith(
      expect.objectContaining({ direction: 'next', method: 'swipe' }),
      expect.objectContaining({ player_layout_version: 3, player_previous_next: false }),
    );
  });

  it('reports the queue button and the ⋯ row as separate surfaces', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    press(recorded.actionBar.at(-1), 'onOpenQueue');
    press(recorded.actionsMenu.at(-1), 'onOpenQueue');
    // The player shows the climb up, and nothing is queued after it.
    expect(queueAnalytics.sheetOpened.mock.calls).toEqual([
      [
        { surface: 'player', boardType: 'kilter', from: 'current', upNextCount: 0 },
        expect.objectContaining({ player_layout_version: 3, player_previous_next: false }),
      ],
      [
        { surface: 'player_menu', boardType: 'kilter', from: 'current', upNextCount: 0 },
        expect.objectContaining({ player_layout_version: 3, player_previous_next: false }),
      ],
    ]);
  });

  it('says the player showed a preview, and how many climbs Up next held (Then-signposts)', () => {
    const current = queueItem(TWELVE_CLIMB, 'queue-twelve');
    queueState.currentClimbQueueItem = current;
    queueState.queue = [current, queueItem(TWELVE_CLIMB, 'queued-a'), queueItem(TWELVE_CLIMB, 'queued-b')];
    const previewQueueItem = queueItem(TWELVE_CLIMB, 'preview-item');
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb: TWELVE_CLIMB, options: { previewQueueItem }, nonce: 1 },
        onOpenQueue: vi.fn(),
      }),
    );
    press(recorded.actionBar.at(-1), 'onOpenQueue');
    expect(queueAnalytics.sheetOpened).toHaveBeenCalledWith(
      { surface: 'player', boardType: 'kilter', from: 'preview', upNextCount: 2 },
      expect.anything(),
    );
  });
});

// #7000: "Lit on the wall" in Put on the wall's gap, wired to the real resolver.
// Its states are pinned in wall-lit.test.ts; these check the inputs PlayCore feeds it.
describe('PlayDrawer wall button reads the wall', () => {
  const connectedBluetooth = () => ({
    isConnected: true,
    staleCurrentHold: null,
    reassertWall: vi.fn(),
    armUndoWallChangeToast: vi.fn(),
    setMirrorIntent: vi.fn(),
    getMirrorIntent: vi.fn(() => undefined),
    retainMirrorIntentFor: vi.fn(),
    sendFramesToBoard: vi.fn(async () => true),
    wallHeldByOtherUser: false,
  });

  it('says Lit on the wall for the current climb on this phone’s link, with this phone as the holder', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = connectedBluetooth();
    lightbulbState.lit = true;
    lightbulbState.localConnected = true;
    lightbulbState.pressAction = 'disconnect';
    renderDrawer();
    expect(recorded.actionBar.at(-1)).toMatchObject({ wallControlState: 'lit', wallHolder: 'self' });
  });

  it('says Put on board with no link, and names no holder', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = { ...connectedBluetooth(), isConnected: false };
    lightbulbState.pressAction = 'connect';
    renderDrawer();
    expect(recorded.actionBar.at(-1)).toMatchObject({ wallControlState: 'connect', wallHolder: null });
  });

  it('offers nothing on a board without lights that this phone is linked to', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = connectedBluetooth();
    lightbulbState.lit = true;
    lightbulbState.localConnected = true;
    lightbulbState.pressAction = 'disconnect';
    lightbulbState.ledless = true;
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBeNull();
  });

  it('offers nothing without Bluetooth at all', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBeNull();
  });
});

// #7000: what a tap on the wall button or the bulb does, through the real
// PlayCore with a mock Bluetooth context.
describe('PlayDrawer wall button taps', () => {
  // "Turn off all lights" marks the climb in a module-wide store; start each case lit.
  beforeEach(() => {
    resetWallCleared();
    resetDriveModeForTests();
    wallControlTapped.mockClear();
    wallHaptics.hapticWarning.mockClear();
    wallHaptics.hapticLight.mockClear();
    announceQueued.mockClear();
  });
  afterEach(() => {
    resetAllSettings();
    resetDriveModeForTests();
  });

  function linkedBluetooth(staleCurrentHold: { queueItemUuid: string; lastCurrentChangeAt: number } | null = null) {
    return {
      isConnected: true,
      loading: false,
      staleCurrentHold,
      reassertWall: vi.fn(),
      armUndoWallChangeToast: vi.fn(),
      clearBoard: vi.fn(async () => true),
      disconnect: vi.fn(async () => undefined),
      setMirrorIntent: vi.fn(),
      getMirrorIntent: vi.fn(() => undefined),
      retainMirrorIntentFor: vi.fn(),
      sendFramesToBoard: vi.fn(async () => true),
      wallHeldByOtherUser: false,
    };
  }
  function linkedTo(bluetooth: ReturnType<typeof linkedBluetooth>, lit: boolean) {
    bluetoothContext.value = bluetooth;
    lightbulbState.localConnected = true;
    lightbulbState.pressAction = 'disconnect';
    lightbulbState.lit = lit;
  }
  function tap(prop: 'onLightbulb' | 'onWallControl' | 'onCommit') {
    const handler = recorded.actionBar.at(-1)?.[prop];
    if (typeof handler !== 'function') {
      throw new Error(`${prop} has no handler`);
    }
    act(() => {
      handler();
    });
  }

  // Marco's phone test: a tap on Disconnect board (lit, not driving) lets go
  // of it, the board sheet's own Disconnect. A hold opens the sheet (below).
  it.each([
    ['the wall button', 'onWallControl', 'button'],
    ['the bulb, back in the first row', 'onLightbulb', 'bulb'],
  ] as const)('a tap on Disconnect board on %s disconnects, and opens no sheet', (_control, prop, control) => {
    // Not driving.
    disconnectAllBluetooth.mockClear();
    boardSheet.opened.mockClear();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = linkedBluetooth();
    linkedTo(bluetooth, true);
    const view = renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('lit');
    expect(recorded.actionBar.at(-1)?.wallGlow).toBeNull();

    tap(prop);

    expect(disconnectAllBluetooth).toHaveBeenCalledOnce();
    expect(boardSheet.opened).not.toHaveBeenCalled();
    expect(bluetooth.clearBoard).not.toHaveBeenCalled();
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
    expect(wallControlTapped).toHaveBeenCalledOnce();
    expect(wallControlTapped).toHaveBeenCalledWith({
      state: 'lit',
      action: 'disconnect',
      control,
      analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
    });
    // Letting go buzzes like a warning, and a screen reader hears it once the link drops.
    expect(wallHaptics.hapticWarning).toHaveBeenCalledOnce();
    expect(announceQueued).not.toHaveBeenCalled();
    act(() => {
      lightbulbState.localConnected = false;
      lightbulbState.lit = false;
      lightbulbState.pressAction = 'connect';
      bluetoothContext.value = { ...bluetooth, isConnected: false };
    });
    view.rerender(drawerElement());
    expect(announceQueued).toHaveBeenCalledWith('ble.barControl.disconnectedLabel');
  });

  // Marco's bug: after a tap-disconnect the face stayed on, read from presence.
  it('puts no face up once the link is gone, whatever presence still says', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = linkedBluetooth();
    linkedTo(bluetooth, true);
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallHolder).toBe('self');

    // The link drops; presence has not caught up and still names a holder,
    // but nobody's link is authoritative.
    act(() => {
      lightbulbState.localConnected = false;
      lightbulbState.pressAction = 'connect';
      lightbulbState.lit = false;
      bluetoothContext.value = { ...bluetooth, isConnected: false };
    });
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallHolder).toBeNull();
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ holder: null, holderFace: null });
  });

  // F1b: confirmed driving glows with the climb's holds, in the player's role colours.
  it('hands the driving wall button the climb’s holds, once per climb and frame', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    act(() => startLiveDrive());
    const view = renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ driving: true });
    const glow = recorded.actionBar.at(-1)?.wallGlow as {
      key: string;
      holds: { x: number; y: number; color: string }[];
      boardWidth: number;
    } | null;
    expect(glow?.holds).toHaveLength(1);
    expect(glow?.holds[0]?.color).toMatch(/^#/);
    expect(glow?.boardWidth).toBeGreaterThan(0);
    // An unrelated re-render hands the same input, so the glow does no work.
    view.rerender(drawerElement());
    expect(recorded.actionBar.at(-1)?.wallGlow).toBe(glow);
  });

  it('keeps a non-driving Re-light board action free of bokeh', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), false);
    crew.shared = true;
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      state: 'dark',
      driving: false,
      tapAction: 'relight',
    });
    expect(recorded.actionBar.at(-1)?.wallGlow).toBeNull();
  });

  it('keeps no-lights board actions free of hold-colour glow', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    lightbulbState.ledless = true;
    lightbulbState.pressAction = 'releaseWall';
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallGlow).toBeNull();
  });

  // #7113: one rule, solo included. A press on the frosted button stops driving
  // and keeps the link; swipes go back to previews until the link drops or the
  // next Put on board.
  const startLiveDrive = (): void => {
    enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: null });
    markDriveLive();
  };
  it.each<[string, () => void]>([
    ["Always drive the wall's drive", driveTheWall],
    ['a live drive', startLiveDrive],
  ])('a tap on You are driving the wall (%s) stops driving and keeps the link', (_case, arrange) => {
    disconnectAllBluetooth.mockClear();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    act(() => arrange());
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      driving: true,
      labelKey: 'youAreDriving',
      tapAction: 'stop_driving',
    });

    tap('onWallControl');

    expect(disconnectAllBluetooth).not.toHaveBeenCalled();
    expect(getDriveMode()).toBeNull();
    expect(isDrivingStoppedForLink()).toBe(true);
    expect(wallControlTapped).toHaveBeenCalledWith({
      state: 'lit',
      action: 'stop_driving',
      control: 'button',
      analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
    });
    expect(wallHaptics.hapticLight).toHaveBeenCalledOnce();
    expect(wallHaptics.hapticWarning).not.toHaveBeenCalled();
    expect(announceQueued).toHaveBeenCalledWith('playView.wallControl.stoppedDriving');
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({
      driving: false,
      labelKey: 'disconnectBoard',
      tapAction: 'disconnect',
    });
  });

  // #7000, the tablet rule: beside a MiniPlayer (the open Duo's pane, a
  // tablet's player route) the player's first row is the wall button, and the
  // bar can draw the player's own board control.
  it('tells the bar the MiniPlayer stands in for its first row, and hands the bar its board control', async () => {
    const { usePaneWallControl } = await import('../pane-wall-control-store');
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    miniPlayerBeside.mirrors = true;
    onTestFinished(() => {
      miniPlayerBeside.mirrors = false;
    });
    const view = renderDrawer();
    expect(recorded.actionBar.at(-1)?.miniPlayerMirrors).toBe(true);
    const handed = renderHook(() => usePaneWallControl());
    expect(handed.result.current?.model.state).toBe('lit');
    // The bar's bulb runs the player's own handler, as `mini_bar`.
    act(() => handed.result.current?.press());
    expect(wallControlTapped).toHaveBeenLastCalledWith({
      state: 'lit',
      action: 'disconnect',
      control: 'mini_bar',
      analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
    });
    view.unmount();
    handed.rerender();
    expect(handed.result.current).toBeNull();
  });

  it('hands the bar nothing on a phone', async () => {
    const { usePaneWallControl } = await import('../pane-wall-control-store');
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.miniPlayerMirrors).toBe(false);
    expect(renderHook(() => usePaneWallControl()).result.current).toBeNull();
  });

  // QA #147: the Climbs header's capsule opened the wall's climb with no link
  // on this phone, and the button said Put on the wall over a lit climb.
  describe('on the wall per presence, no link', () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    function unlinkedOnTheWall(sentAt: string) {
      queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
      wallClimbState.uuid = TWELVE_CLIMB.uuid;
      wallClimbState.sentAt = sentAt;
      // The #4979 hold: the auto-sender would keep the current climb dark.
      const bluetooth = {
        ...linkedBluetooth({ queueItemUuid: 'queue-twelve', lastCurrentChangeAt: Date.now() - 5 * 3600_000 }),
        isConnected: false,
      };
      bluetoothContext.value = bluetooth;
      lightbulbState.localConnected = false;
      lightbulbState.pressAction = 'connect';
      lightbulbState.lit = false;
      return bluetooth;
    }

    it('says the climb is on the wall under an hour, and the tap connects and lights it again through the hold', async () => {
      const bluetooth = unlinkedOnTheWall(minutesAgo(10));
      renderDrawer();
      const model = recorded.actionBar.at(-1)?.wallControl as {
        state: string;
        look: string;
        holder: unknown;
        driving: boolean;
      };
      expect(model).toMatchObject({ state: 'on_wall_unlinked', look: 'ready', holder: null, driving: false });
      // The unlinked wall stays plain until this phone is driving it.
      expect(recorded.actionBar.at(-1)?.wallGlow).toBeNull();

      tap('onWallControl');
      await act(async () => {
        await Promise.resolve();
      });
      expect(lightbulbState.connect).toHaveBeenCalledWith(
        'play_drawer',
        expect.objectContaining({ uuid: TWELVE_CLIMB.uuid }),
      );
      // Lit explicitly, never left to the auto-send the hold would stop, and
      // carried to the link this press brought up (it can mount in this render).
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
      expect(bluetooth.reassertWall).toHaveBeenCalledWith({ carryToConnect: true });
      expect(wallControlTapped).toHaveBeenCalledWith({
        state: 'on_wall_unlinked',
        action: 'relight',
        control: 'button',
        analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
      });
    });

    it("offers a connect past the hour, never a preview's put-up", () => {
      unlinkedOnTheWall(minutesAgo(61));
      renderDrawer();
      expect(recorded.actionBar.at(-1)?.wallControlState).toBe('connect');
    });
  });

  it('hands the bar the climber’s board control choice', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    setSetting('playerButtonsV4', {
      version: 1,
      order: ['mirror', 'favorite', 'queue', 'share', 'angle'],
      visible: { mirror: true, favorite: true, queue: true, share: false, angle: false },
      boardControl: 'lightbulb',
    });
    onTestFinished(() => resetAllSettings());
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.boardControl).toBe('lightbulb');
  });

  // 2.7: Wall Control Tapped says why the climb on screen is a preview.
  it.each([
    ['default', false],
    ['session', true],
  ] as const)('logs Put on board from a %s preview with its reason', (reason, shared) => {
    crew.shared = shared;
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    const other = climbOn('kilter', 1, 40, 'OTHER00000000000000000000000CCCC');
    render(
      createElement(PlayDrawer, {
        presentation: 'pane' as const,
        boardConfig: TWELVE_BY_TWELVE,
        openTarget: { climb: other, options: { previewQueueItem: queueItem(other, 'preview-other') }, nonce: 1 },
        onOpenQueue: vi.fn(),
      }),
    );
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('put_on_wall');

    tap('onWallControl');

    expect(wallControlTapped).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ state: 'put_on_wall', action: 'put_on_wall', previewReason: reason }),
    );
  });

  it("relays a tap on a crewmate's board to their phone, and never disconnects", () => {
    disconnectAllBluetooth.mockClear();
    lightbulbState.onPress.mockClear();
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    lightbulbState.holderIsAuthoritative = true;
    lightbulbState.pressAction = 'relay';
    onTestFinished(() => {
      lightbulbState.holderIsAuthoritative = false;
    });
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('crew');

    tap('onWallControl');

    expect(lightbulbState.onPress).toHaveBeenCalledOnce();
    expect(disconnectAllBluetooth).not.toHaveBeenCalled();
    expect(wallControlTapped).toHaveBeenCalledWith({
      state: 'crew',
      action: 'relay',
      control: 'button',
      analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
    });
  });

  it('opens the board sheet from a hold on the wall button and from ⋯ › Board controls, connected', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    linkedTo(linkedBluetooth(), true);
    renderDrawer();

    const hold = recorded.actionBar.at(-1)?.onWallControlLongPress;
    if (typeof hold !== 'function') {
      throw new Error('no hold');
    }
    act(() => {
      hold();
    });
    expect(boardSheet.opened).toHaveBeenLastCalledWith({ surface: 'play_drawer', source: 'button' });
    expect(boardSheet.props.at(-1)).toMatchObject({ visible: true, showLightingSwitches: false });
    expect(disconnectAllBluetooth).not.toHaveBeenCalled();

    const menuRow = recorded.actionsMenu.at(-1)?.onOpenBoardControls;
    if (typeof menuRow !== 'function') {
      throw new Error('no ⋯ › Board controls');
    }
    act(() => {
      menuRow();
    });
    expect(boardSheet.opened).toHaveBeenLastCalledWith({ surface: 'play_drawer', source: 'player_menu' });
  });

  it('offers no hold and no ⋯ › Board controls without a link', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = { ...linkedBluetooth(), isConnected: false };
    lightbulbState.pressAction = 'connect';
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.onWallControlLongPress).toBeUndefined();
    expect(recorded.actionsMenu.at(-1)?.onOpenBoardControls).toBeUndefined();
  });

  // #7113 PR 3: the swipe, its screen-reader action, prepared hold geometry and
  // the board sheet's row, all behind `wall-swipe-to-drive`.
  describe('swipe to drive', () => {
    const putOnBoardWithNoLink = () => {
      queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
      bluetoothContext.value = { ...linkedBluetooth(), isConnected: false };
      lightbulbState.pressAction = 'connect';
    };

    it('keeps non-driving Connect plain with the flag off and wires no swipe, drive action or sheet row', () => {
      putOnBoardWithNoLink();
      renderDrawer();
      const bar = recorded.actionBar.at(-1);
      expect(bar?.wallControl).toMatchObject({ swipeAction: 'drive', driving: false });
      expect(bar?.onWallControlSwipe).toBeUndefined();
      expect(bar?.onWallControlSwipeCancel).toBeUndefined();
      expect(bar?.onWallControlDrive).toBeUndefined();
      expect(bar?.wallGlow).toBeNull();
      expect(recorded.actionsMenu.at(-1)?.onOpenBoardControls).toBeUndefined();
    });

    it('offers the swipe without preparing frost until driving is confirmed', () => {
      swipeToDrive.on = true;
      putOnBoardWithNoLink();
      renderDrawer();
      const bar = recorded.actionBar.at(-1);
      expect(bar?.onWallControlSwipe).toEqual(expect.any(Function));
      expect(bar?.onWallControlSwipeCancel).toEqual(expect.any(Function));
      expect(bar?.onWallControlDrive).toEqual(expect.any(Function));
      expect(bar?.wallGlow).toBeNull();
    });

    it('opens ⋯ › Board controls with no link, offering Light every climb', () => {
      swipeToDrive.on = true;
      putOnBoardWithNoLink();
      renderDrawer();
      const menuRow = recorded.actionsMenu.at(-1)?.onOpenBoardControls;
      if (typeof menuRow !== 'function') {
        throw new Error('no ⋯ › Board controls');
      }
      act(() => {
        menuRow();
      });
      expect(boardSheet.opened).toHaveBeenLastCalledWith({ surface: 'play_drawer', source: 'player_menu' });
      const sheet = boardSheet.props.at(-1);
      expect(sheet?.visible).toBe(true);
      expect(sheet?.onDrive).toEqual(expect.any(Function));
    });
  });

  // #4979: a climb current for 4 h is held dark on the connect's first write.
  // A press that connects asked for the climb, so it lights through the hold in
  // ONE press, on every path that connects: Put on board, its keep-lighting
  // window, and the swipe's drive. Light again is pinned above ("on the wall
  // per presence, no link"). The provider's half (the reassert that lands with
  // the link) is pinned in bluetooth-provider-wall-confirm.test.tsx.
  describe('one press through the #4979 hold', () => {
    const HELD = { queueItemUuid: 'queue-twelve', lastCurrentChangeAt: Date.parse('2026-10-20T08:00:00Z') };
    function noLink() {
      queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
      const bluetooth = { ...linkedBluetooth(), isConnected: false };
      bluetoothContext.value = bluetooth;
      lightbulbState.pressAction = 'connect';
      return bluetooth;
    }
    /** The link comes up and the provider's first write meets the hold (or not). */
    function linkUp(
      view: ReturnType<typeof renderDrawer>,
      bluetooth: ReturnType<typeof noLink>,
      hold: typeof HELD | null,
    ) {
      act(() => {
        bluetoothContext.value = { ...bluetooth, isConnected: true, staleCurrentHold: hold };
        lightbulbState.localConnected = true;
        lightbulbState.pressAction = 'disconnect';
      });
      view.rerender(drawerElement());
    }
    const flush = () =>
      act(async () => {
        await Promise.resolve();
      });

    it('Put on board connects, and the hold it meets is let go at once', async () => {
      const bluetooth = noLink();
      const view = renderDrawer();
      expect(recorded.actionBar.at(-1)?.wallControlState).toBe('connect');

      tap('onWallControl');
      await flush();
      expect(lightbulbState.connect).toHaveBeenCalledWith(
        'play_drawer',
        expect.objectContaining({ uuid: TWELVE_CLIMB.uuid }),
      );
      expect(bluetooth.reassertWall).not.toHaveBeenCalled();

      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
    });

    it('Put on board opens its keep-lighting window and lights through the hold, still one press', async () => {
      swipeToDrive.on = true;
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      await flush();
      // The window arms at the press and goes live at the lit confirm.
      expect(getDriveMode()).toMatchObject({ phase: 'arming', startedBy: 'tap', windowMs: 45_000 });

      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
    });

    // The picker stays open while the climber finds their board: the minute the
    // relight waits for counts from the connect, not from the press.
    it('lights through the hold after a picker that stayed open past a minute', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      vi.setSystemTime(Date.parse('2026-11-02T10:00:00Z'));
      let finishConnect: (connected: boolean) => void = () => undefined;
      lightbulbState.connect.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishConnect = resolve;
          }),
      );
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      vi.setSystemTime(Date.parse('2026-11-02T10:01:30Z'));
      await act(async () => {
        finishConnect(true);
        await Promise.resolve();
      });

      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
    });

    // iOS links before the connect's promise settles: the hold can land while
    // the connect is still on its way, however long the picker stayed open.
    it('lights through a hold that lands while a long connect is still settling', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      vi.setSystemTime(Date.parse('2026-11-02T10:00:00Z'));
      lightbulbState.connect.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      vi.setSystemTime(Date.parse('2026-11-02T10:01:30Z'));
      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
    });

    it('lets a hold that lands more than a minute after the link stand', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      vi.setSystemTime(Date.parse('2026-11-02T10:00:00Z'));
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      await flush();
      vi.setSystemTime(Date.parse('2026-11-02T10:01:01Z'));
      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    });

    it('lets the hold stand after a connect that failed, when a later link meets it', async () => {
      lightbulbState.connect.mockImplementationOnce(async () => false);
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      await flush();
      // Another control (the bulb) connects later: the bulb keeps the hold by design.
      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    });

    it('lets a hold on another climb stand', async () => {
      const bluetooth = noLink();
      const view = renderDrawer();

      tap('onWallControl');
      await flush();
      linkUp(view, bluetooth, { ...HELD, queueItemUuid: 'queue-other' });
      expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    });

    it('lets the hold stand when no press asked for the climb', () => {
      const bluetooth = noLink();
      const view = renderDrawer();
      linkUp(view, bluetooth, HELD);
      expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    });

    it('the swipe’s drive connects, then re-asserts the held climb once', async () => {
      swipeToDrive.on = true;
      const bluetooth = noLink();
      renderDrawer();
      const drive = recorded.actionBar.at(-1)?.onWallControlDrive;
      if (typeof drive !== 'function') {
        throw new Error('no drive action');
      }

      act(() => {
        drive('button');
      });
      await flush();

      expect(lightbulbState.connect).toHaveBeenCalledOnce();
      expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
      expect(bluetooth.reassertWall).toHaveBeenCalledWith({ carryToConnect: true });
      expect(getDriveMode()).toMatchObject({ phase: 'arming', startedBy: 'action', windowMs: null });
    });
  });

  it('re-lights the #4979 held climb on a tap, with no Put on the wall beside it', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = linkedBluetooth({
      queueItemUuid: 'queue-twelve',
      lastCurrentChangeAt: Date.parse('2026-10-20T08:00:00Z'),
    });
    linkedTo(bluetooth, true);
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.commitButton).toBeNull();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBe('dark');

    tap('onWallControl');

    expect(bluetooth.armUndoWallChangeToast).toHaveBeenCalledOnce();
    expect(bluetooth.reassertWall).toHaveBeenCalledOnce();
    expect(bluetooth.clearBoard).not.toHaveBeenCalled();
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
  });

  it('gives a climb the connected wall can’t light no control, and a tap does nothing', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = linkedBluetooth();
    linkedTo(bluetooth, true);
    lightbulbState.ledless = true;
    renderDrawer();
    expect(recorded.actionBar.at(-1)?.wallControlState).toBeNull();

    tap('onWallControl');

    expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    expect(bluetooth.clearBoard).not.toHaveBeenCalled();
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
  });

  it('does not answer the busy-wall question from the bulb that comes back with it', () => {
    crew.shared = true;
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    const bluetooth = linkedBluetooth();
    linkedTo(bluetooth, false);
    const PREVIEW = climbOn('kilter', 1, 40, 'PREVIEW000000000000000000000CCCC');
    const props = {
      presentation: 'pane' as const,
      boardConfig: TWELVE_BY_TWELVE,
      openTarget: { climb: PREVIEW, nonce: 1 },
      onOpenQueue: vi.fn(),
    };
    const screen = render(createElement(PlayDrawer, props));
    expect(recorded.actionBar.at(-1)?.commitButton).toBe('putOnWall');

    // Someone lights a third climb while this climber looks around.
    wallClimbState.uuid = 'SOMEONE-ELSES-CLIMB';
    screen.rerender(createElement(PlayDrawer, props));
    flushOpeningFrame();
    tap('onWallControl');
    expect(recorded.actionBar.at(-1)?.commitButton).toBe('confirm');
    setCurrentClimb.mockClear();

    tap('onLightbulb');

    expect(recorded.actionBar.at(-1)?.commitButton).toBe('confirm');
    expect(setCurrentClimb).not.toHaveBeenCalled();
    expect(bluetooth.reassertWall).not.toHaveBeenCalled();
    expect(lightbulbState.onPress).not.toHaveBeenCalled();
    expect(wallControlTapped).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'noop',
        control: 'bulb',
        analyticsContext: expect.objectContaining({ player_layout_version: 3 }),
      }),
    );
  });

  it('hands the bar one model for both views, and the bulb’s tap runs the same handler', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-twelve');
    bluetoothContext.value = { ...linkedBluetooth(), isConnected: false };
    lightbulbState.pressAction = 'connect';
    renderDrawer();
    const props = recorded.actionBar.at(-1);
    expect(props?.wallControlState).toBe('connect');
    // The words come from the model (wall-control-text.ts); the layout rule is
    // pinned in resolve-action-bar-layout.test.ts.
    expect(props?.wallControl).toMatchObject({
      labelKey: 'putOnBoard',
      a11yHintKey: 'connectHint',
      tapAction: 'connect',
      swipeAction: 'drive',
    });

    tap('onLightbulb');

    // The current climb rides along: its board picks the board to connect to (#7001).
    expect(lightbulbState.connect).toHaveBeenCalledWith(
      'play_drawer',
      expect.objectContaining({ uuid: TWELVE_CLIMB.uuid }),
    );
  });
});

describe('preview-first angle changes', () => {
  it('keeps a solo preview on screen without reactivating the committed climb', () => {
    queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-current');
    const previewClimb = { ...TWELVE_CLIMB, uuid: 'angle-preview', frames: 'p1200r15' };
    const previewItem = queueItem(previewClimb, 'preview-slot');
    const target = { climb: previewClimb, options: { previewQueueItem: previewItem }, nonce: 1 };
    const element = (angle: number) =>
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig: { ...TWELVE_BY_TWELVE, angle },
        onOpenQueue: onOpenQueueForDrawer,
        openTarget: target,
      });
    const view = render(element(40));
    expect(lastBoardProps().currentFrames).toBe(previewClimb.frames);
    view.rerender(element(45));
    expect(lastBoardProps().currentFrames).toBe(previewClimb.frames);
    expect(recorded.playback.at(-1)?.viewOnly).toBe(true);
    expect(setCurrentClimb).not.toHaveBeenCalled();
    view.unmount();
  });

  // Driving the wall, an angle change takes the player back to the wall's
  // climb. A switch lands on the new board's remembered angle (#8510), which
  // is not the climber changing the angle: the climb they switched for stays.
  describe('across a board switch while driving', () => {
    afterEach(() => resetDriveModeForTests());
    // The climb on screen, as the heart asks about it.
    const shownClimbUuid = () => recorded.favoriteStatus.at(-1)?.uuid;
    const HOMEWALL_HERE = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 35 };
    // No holds to place, so it fits the Homewall it is switched to.
    const homewallClimb = { ...climbOn('kilter', 8, 30, 'HOMEWALLSWITCH00000000000000DDDD'), frames: '' } as Climb;
    const homewallItem = queueItem(homewallClimb, 'preview-homewall');
    const target = { climb: homewallClimb, options: { previewQueueItem: homewallItem }, nonce: 1 };
    const element = (boardConfig: BoardConfig, onSwitchBoard: () => Promise<SwitchBoardOutcome> | void) =>
      createElement(PlayDrawer, {
        presentation: 'pane',
        boardConfig,
        onOpenQueue: onOpenQueueForDrawer,
        onSwitchBoard,
        resolveSwitchBoard,
        openTarget: target,
      });
    // Bluetooth on, the switched-to board not linked yet, the wall driven live.
    const driveLiveUnlinked = () => {
      queueState.currentClimbQueueItem = queueItem(TWELVE_CLIMB, 'queue-current');
      bluetoothContext.value = {
        isConnected: false,
        loading: false,
        staleCurrentHold: null,
        reassertWall: vi.fn(),
        armUndoWallChangeToast: vi.fn(),
        setMirrorIntent: vi.fn(),
        getMirrorIntent: vi.fn(() => undefined),
        retainMirrorIntentFor: vi.fn(),
        sendFramesToBoard: vi.fn(async () => true),
        wallHeldByOtherUser: false,
      };
      lightbulbState.pressAction = 'connect';
      act(() => {
        enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: null });
        markDriveLive();
      });
    };

    it('keeps the climb it switched for on screen, now ready to put up', () => {
      driveLiveUnlinked();
      const onSwitchBoard = vi.fn();
      const view = render(element(TWELVE_BY_TWELVE, onSwitchBoard));
      expect(recorded.actionBar.at(-1)?.wallControlState).toBe('switch_board');
      expect(shownClimbUuid()).toBe(homewallClimb.uuid);

      pressBar('onWallControl');
      expect(onSwitchBoard).toHaveBeenCalledOnce();
      // The switch lands: the Homewall is the board now, at its own angle.
      view.rerender(element(HOMEWALL_HERE, onSwitchBoard));

      expect(shownClimbUuid()).toBe(homewallClimb.uuid);
      expect(recorded.playback.at(-1)?.viewOnly).toBe(true);
      expect(recorded.actionBar.at(-1)?.commitButton).toBe('putOnWall');
      expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ labelKey: 'putOnBoard' });
      expect(setCurrentClimb).not.toHaveBeenCalled();
      view.unmount();
    });

    // The Homewall remembered at the same 40° as the board left: the switch
    // changes no angle, so nothing spends the switch's hold on the climb.
    it('goes back to the wall climb at the next angle change after a switch at the same angle', () => {
      driveLiveUnlinked();
      const onSwitchBoard = vi.fn();
      const homewallAtSameAngle = { ...HOMEWALL_HERE, angle: TWELVE_BY_TWELVE.angle };
      const view = render(element(TWELVE_BY_TWELVE, onSwitchBoard));

      pressBar('onWallControl');
      expect(onSwitchBoard).toHaveBeenCalledOnce();
      view.rerender(element(homewallAtSameAngle, onSwitchBoard));
      expect(shownClimbUuid()).toBe(homewallClimb.uuid);

      // The climber moves the angle pill on the board they switched to.
      view.rerender(element({ ...homewallAtSameAngle, angle: 45 }, onSwitchBoard));
      expect(shownClimbUuid()).toBe(TWELVE_CLIMB.uuid);
      view.unmount();
    });

    it('keeps nothing for a switch that failed, so a later change of board drops the preview', async () => {
      driveLiveUnlinked();
      const onSwitchBoard = vi.fn(async (): Promise<SwitchBoardOutcome> => 'failed');
      const view = render(element(TWELVE_BY_TWELVE, onSwitchBoard));

      pressBar('onWallControl');
      expect(onSwitchBoard).toHaveBeenCalledOnce();
      await act(async () => {
        await onSwitchBoard.mock.results[0]?.value;
      });
      // The climber then picks the Homewall some other way, at its own angle.
      view.rerender(element(HOMEWALL_HERE, onSwitchBoard));
      expect(shownClimbUuid()).toBe(TWELVE_CLIMB.uuid);
      view.unmount();
    });

    it.each([false, true])('angle change while driving a shared preview: %s', (sharedClimb) => {
      driveLiveUnlinked();
      const hold = getPlaylistRenderBoardTarget(TWELVE_BY_TWELVE).holdsData?.[0]?.id;
      const climb = { ...TWELVE_CLIMB, uuid: 'angle-preview', angle: 35, frames: `p${hold}r15` };
      const showOnMyBoard = vi.fn();
      const options = { previewQueueItem: queueItem(climb, 'preview-slot'), sharedClimb, showOnMyBoard };
      const openTarget = { climb, options, nonce: 1 };
      const sameBoard = (angle: number) =>
        createElement(PlayDrawer, {
          presentation: 'pane',
          boardConfig: { ...TWELVE_BY_TWELVE, angle },
          onOpenQueue: onOpenQueueForDrawer,
          openTarget,
        });
      const view = render(sameBoard(35));
      expect(shownClimbUuid()).toBe(climb.uuid);
      if (sharedClimb) {
        expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ switchBoard: { via: 'preview' } });
        pressBar('onWallControl');
        expect(showOnMyBoard).toHaveBeenCalledOnce();
        gradeRead.isLoading = true;
      }
      view.rerender(sameBoard(40));
      expect(shownClimbUuid()).toBe(sharedClimb ? climb.uuid : TWELVE_CLIMB.uuid);
      if (!sharedClimb) {
        return;
      }
      pressBar('onWallControl');
      expect(setCurrentClimb).not.toHaveBeenCalled();
      expect(lightbulbState.connect).not.toHaveBeenCalled();
      gradeRead.isLoading = false;
      gradeRead.data = { ...climb, angle: 40, difficulty: '7B' };
      view.rerender(sameBoard(40));
      expect(recorded.actionBar.at(-1)?.wallControl).toMatchObject({ labelKey: 'putOnBoard' });
      pressBar('onWallControl');
      expect(setCurrentClimb.mock.calls[0]?.[0].climb).toMatchObject({ uuid: climb.uuid, angle: 40, difficulty: '7B' });
      gradeRead.data = undefined;
      view.unmount();
    });
  });
});
