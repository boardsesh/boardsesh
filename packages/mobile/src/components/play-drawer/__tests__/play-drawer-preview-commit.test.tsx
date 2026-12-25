// @vitest-environment jsdom
// What a preview hands the queue and the wall. A preview that only looks shows
// each climb at its own angle (`angleFollowsClimb`); what goes into the queue has
// to stay what it was before that rule. Every case runs twice, with a board that
// never follows its climbs (before) and with one that does, and compares.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, useMemo, useRef, type ReactNode } from 'react';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { ClimbQueueItem } from '@boardsesh/queue';
import { getPlaylistRenderBoardTarget } from '../../../lib/playlists/playlist-climb-render-board';
import type { BoardConfig } from '../play-drawer-types';
import './helpers/unopened-player-sheets';

type Props = Record<string, unknown>;
type OwnBoard = Pick<UserBoard, 'uuid' | 'gymUuid' | 'boardType' | 'layoutId' | 'sizeId' | 'setIds' | 'angle'>;

const recorded = vi.hoisted(() => ({
  board: [] as Props[],
  actionBar: [] as Props[],
  headers: [] as Props[],
  sections: [] as Props[],
  actionsMenu: [] as Props[],
}));
const setCurrentClimb = vi.hoisted(() => vi.fn());
const playNext = vi.hoisted(() => vi.fn(async () => 'added'));
const queueState = vi.hoisted(() => ({ queue: [] as unknown[], currentClimbQueueItem: null as unknown }));
const navigation = vi.hoisted(() => ({ state: {} as Props }));
const room = vi.hoisted(() => ({
  active: null as unknown,
  gymBoards: undefined as unknown[] | undefined,
  unreadAt: 0,
}));

const nothing = vi.hoisted(() => () => null);
const listed = vi.hoisted(() => (calls: Props[]) => (props: Props) => {
  calls.push(props);
  return null;
});
vi.mock('../DeferredBoard', () => ({ DeferredBoard: listed(recorded.board) }));
vi.mock('../DeferredSections', () => ({ DeferredSections: listed(recorded.sections) }));
vi.mock('../PlayDrawerActionBar', () => ({ PlayDrawerActionBar: listed(recorded.actionBar) }));
vi.mock('../PlayDrawerActionsMenu', () => ({ PlayDrawerActionsMenu: listed(recorded.actionsMenu) }));
vi.mock('../PlayDrawerHeader', () => ({
  useLivePlayDrawerHeaderModel: (props: Props) =>
    props.climb ? { headerProps: props, reduceMotion: false, layoutFingerprint: '' } : null,
  describePlayDrawerGrade: () => 'V5',
  PreparedPlayDrawerHeader: ({ model, ...props }: { model: { headerProps: Props } } & Props) => {
    recorded.headers.push({ ...model.headerProps, ...props });
    return null;
  },
  LivePlayDrawerHeader: listed(recorded.headers),
}));
vi.mock('../SwipeableHeader', () => ({
  SwipeableHeader: ({ current }: { current?: ReactNode }) => createElement('div', null, current),
}));
vi.mock('../SharedClimbNotice', () => ({ SharedClimbNotice: nothing }));
vi.mock('../PlayDrawerSectionsSheet', () => ({ PlayDrawerSectionsSheet: nothing }));
vi.mock('../WallStatePill', () => ({ WallStatePill: nothing }));
vi.mock('../TrackEndCard', () => ({ TrackEndCard: nothing }));
vi.mock('../WorkoutRunnerOverlay', () => ({ WorkoutRunnerOverlay: nothing }));
vi.mock('../BoardRenderUnavailable', () => ({ BoardRenderUnavailable: nothing }));
vi.mock('../PlayDrawerStatusBarScrim', () => ({ PlayDrawerStatusBarScrim: nothing }));
vi.mock('../PlayListContext', () => ({ PlayListContext: nothing }));
vi.mock('../AngleSelectorSheet', () => ({ AngleSelectorSheet: nothing }));
vi.mock('../LostHoldsBanner', () => ({ LostHoldsBanner: nothing }));
vi.mock('../../LogAscentSheet', () => ({ LogAscentSheet: nothing }));
vi.mock('../../EmptyState', () => ({ EmptyState: nothing }));
vi.mock('../../Icon', () => ({ Icon: nothing }));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: nothing, useChromeIconButtonSize: () => 44 }));
vi.mock('../../AddBetaVideoSheet', () => ({ AddBetaVideoSheet: nothing }));
vi.mock('../../AddToPlaylistSheet', () => ({ AddToPlaylistSheet: nothing }));
vi.mock('../../report-climb/ReportClimbSheet', () => ({ ReportClimbSheet: nothing }));
vi.mock('../../onboarding/PlayerPreviewTip', () => ({ PlayerPreviewTip: nothing }));
vi.mock('../../playback/PlaybackControls', () => ({ PlaybackControls: nothing }));
vi.mock('../../ble/BleControlSheetHost', () => ({ BleControlSheetHost: nothing }));
vi.mock('../../queue-control/RestTimerPillHost', () => ({ RestTimerPillHost: nothing }));
vi.mock('../../create-climb/use-create-climb-navigation', () => ({
  useCreateClimbNavigation: () => ({ openRemix: vi.fn(), openEdit: vi.fn(), resetActionGuard: vi.fn() }),
}));

vi.mock('react-native', () => {
  const Box = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
    View: Box,
    Pressable: Box,
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFillObject: {} },
    Platform: { OS: 'web', select: (spec: Props) => spec.web ?? spec.default },
    PixelRatio: { get: () => 3 },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    AccessibilityInfo: { announceForAccessibility: vi.fn() },
  };
});
vi.mock('react-native-mmkv', () => {
  const store = new Map<string, string>();
  return {
    createMMKV: () => ({
      getString: (key: string) => store.get(key),
      set: (key: string, stored: string) => store.set(key, stored),
      remove: (key: string) => store.delete(key),
      clearAll: () => store.clear(),
    }),
  };
});
vi.mock('react-native-gesture-handler', () => {
  const Box = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return { ScrollView: Box, LegacyScrollView: Box, GestureDetector: Box, Gesture: { Simultaneous: () => ({}) } };
});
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

vi.mock('@boardsesh/play-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/play-view')>()),
  findUpcomingQueueItemsWithSuggestions: () => [],
  computeNavigationTargetsWithSuggestions: () => navigation.state,
  countRemainingQueueItemsWithSuggestions: () => 0,
}));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/queue-navigation-analytics', () => ({
  trackQueueNavigation: vi.fn(),
  trackQueueSheetOpened: vi.fn(),
}));
vi.mock('../../../lib/analytics-board-connect', () => ({ trackBoardControlsOpened: vi.fn() }));
vi.mock('../../../lib/analytics-wall-control', () => ({
  trackWallControlTapped: vi.fn(),
  trackWallControlShown: vi.fn(),
  trackDriveModeEnded: vi.fn(),
  trackDriveModeStarted: vi.fn(),
}));
vi.mock('../../../lib/haptics', () => ({
  hapticSuccess: vi.fn(),
  hapticMedium: vi.fn(),
  hapticWarning: vi.fn(),
  hapticLight: vi.fn(),
  hapticSelection: vi.fn(),
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../lib/boards/use-crew-gym-board-held', () => ({ useCrewGymBoardHeld: () => false }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: room.active }) }));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: () => ({ data: room.gymBoards, isPlaceholderData: false }),
}));
vi.mock('../../../lib/graphql/hooks', () => {
  // The server's answer for a climb at an angle: there at once (but at `room.unreadAt`), the same object each time.
  const answers = new Map<string, Props>();
  const answer = ({ climbUuid, angle }: { climbUuid: string; angle: number }) => {
    const key = `${climbUuid}|${angle}`;
    answers.set(key, answers.get(key) ?? { uuid: climbUuid, angle, difficulty: `graded at ${angle}` });
    return answers.get(key);
  };
  const favorite = { mutate: vi.fn() };
  return {
    useClimb: (asked: { climbUuid: string; angle: number } | null) => ({
      isLoading: false,
      data: asked && asked.angle !== room.unreadAt ? answer(asked) : undefined,
    }),
    useGymBoards: () => ({ data: room.gymBoards }),
    useProfile: () => ({ data: undefined }),
    useToggleFavorite: () => favorite,
    useFavoriteStatus: () => ({ data: undefined }),
  };
});
vi.mock('../../../providers/theme-provider', () => {
  const theme = { systemColors: {} };
  return { useTheme: () => theme };
});
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../providers/queue-provider', () => {
  const steps = { nextClimb: vi.fn(), previousClimb: vi.fn(), addToQueue: vi.fn() };
  const actions = { ...steps, getQueueSnapshot: () => queueState, setCurrentClimb, playNext };
  const session = { sessionId: null, sessionMemberUserIds: new Set() };
  return {
    useQueueData: () => queueState,
    useQueueActions: () => actions,
    useQueueSessionId: () => session,
    useQueueSessionControls: () => session,
    useIsSharedSession: () => false,
    useIsCrewSession: () => false,
    usePlaylistSuggestionSource: () => null,
  };
});
vi.mock('../../../providers/bluetooth-provider', () => {
  const link = {
    isConnected: true,
    loading: false,
    staleCurrentHold: null,
    reassertWall: vi.fn(),
    armUndoWallChangeToast: vi.fn(),
    setMirrorIntent: vi.fn(),
    getMirrorIntent: () => undefined,
    retainMirrorIntentFor: vi.fn(),
    sendFramesToBoard: vi.fn(async () => true),
    wallHeldByOtherUser: false,
  };
  return { useOptionalBluetoothContext: () => link };
});
vi.mock('../../ble/use-lightbulb-control', () => {
  const bulb = {
    lit: true,
    ledless: false,
    localConnected: true,
    pending: false,
    onPress: vi.fn(),
    connect: vi.fn(async () => true),
    moveToClimbBoard: vi.fn(async () => true),
    pressAction: 'disconnect',
    holderIsAuthoritative: false,
  };
  return { useLightbulbControl: () => bulb };
});
vi.mock('../use-wall-climb', () => ({
  useWallClimb: () => ({ uuid: null, name: null, sentAt: null }),
  usePresenceClearedClimbUuid: () => null,
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../hooks/use-display-grade', () => ({ useDisplayGrade: () => ({ boardseshActive: false }) }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => null }));
vi.mock('../../../hooks/use-share-climb', () => ({ useShareClimb: () => vi.fn() }));
vi.mock('../copy-climb-name', () => ({ copyClimbName: vi.fn() }));
vi.mock('../use-comp-wall-control', () => ({ useCompWallControl: (model: unknown) => model }));
vi.mock('../use-mini-player-mirrors', () => ({ useMiniPlayerMirrorsPlayer: () => false }));
vi.mock('../use-deliberate-scroll-gesture', () => ({ useDeliberateScrollGesture: () => ({}) }));
vi.mock('../use-workout-stage-label', () => ({ useWorkoutQueueUuids: () => [], useWorkoutStageParts: () => null }));
vi.mock('../use-play-drawer-wake-lock', () => ({ usePlayDrawerWakeLock: () => undefined }));
vi.mock('../use-mobile-playback', () => ({
  useMobilePlayback: () => ({ isAnimatable: false, currentFrameString: '' }),
}));
vi.mock('../use-drawer-dismiss-gesture', () => {
  const dismiss = { gesture: { enabled: () => ({}) }, translateY: { value: 0 }, gestureRef: { current: undefined } };
  return { useDrawerDismissGesture: () => dismiss };
});

const { PlayCore } = await import('../PlayCore');
const { usePreviewBoard } = await import('../../../lib/boards/use-preview-board');
const { boardLooselyMatches } = await import('../../../lib/boards/board-matches');
const { enterDriveMode, markDriveLive, resetDriveModeForTests } = await import('../drive-mode-store');

// The climber's own board, and a bigger one of the same model.
const OWN: OwnBoard = {
  uuid: 'own-kilter',
  gymUuid: 'the-gym',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 14,
  setIds: '1,20',
  angle: 40,
};
const BIGGER = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 25 };
const HOMEWALL = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 25 };
const HOMEWALL_BOARD: OwnBoard = { ...OWN, ...HOMEWALL, uuid: 'homewall', boardType: 'kilter', angle: 35 };

/** The board a tap at 25 opened, and that climb with the next one of the list, set at 50. */
function listOn(openedOn: BoardConfig) {
  const frames = `p${getPlaylistRenderBoardTarget(openedOn).holdsData?.[0]?.id}r15`;
  const [first, second] = [25, 50].map((angle) => {
    const climb = { uuid: `set-at-${angle}`, name: '', frames, difficulty: `graded at ${angle}`, angle };
    const board = { boardType: openedOn.boardName, layoutId: openedOn.layoutId };
    return { uuid: `item-${angle}`, climb: { ...climb, ...board } } as unknown as ClimbQueueItem;
  });
  return { first, second };
}

const resolveSwitchBoard = () => ({ via: 'picker' as const, name: 'Homewall' });

/** The drawer host, as far as the board of a preview goes. */
function Player({ openedOn, first, onSwitchBoard }: { openedOn: BoardConfig; first: ClimbQueueItem } & Props) {
  const active = room.active as UserBoard;
  const own = useMemo(() => ({ ...active, boardName: active.boardType }) as BoardConfig, [active]);
  // A switch to the climb's board drops the override (`onSwitched`).
  const switched = active.uuid === HOMEWALL_BOARD.uuid;
  const { board, reachableBoardKeys } = usePreviewBoard(switched ? null : openedOn, active);
  const boardMismatch = board !== null && !boardLooselyMatches(board, own);
  const openTarget = useRef({ climb: first.climb as Climb, options: { previewQueueItem: first }, nonce: 1 }).current;
  return createElement(PlayCore, {
    presentation: 'pane',
    boardConfig: board ?? own,
    boardMismatch,
    reachableBoardKeys,
    openTarget,
    onOpenQueue: nothing,
    onSwitchBoard: onSwitchBoard as () => void,
    resolveSwitchBoard,
  });
}

function open(openedOn: BoardConfig, follows: boolean, nextClimb?: Climb) {
  const { first, second } = listOn(openedOn);
  const nextItem = nextClimb ? { uuid: 'item-next', climb: nextClimb } : second;
  navigation.state = { nextItem, prevItem: first, canNext: true, canPrevious: true };
  const board = follows ? { ...openedOn, angleFollowsClimb: true } : openedOn;
  const client = new QueryClient();
  const element = () =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(Player, { openedOn: board, first, onSwitchBoard: vi.fn() }),
    );
  const view = render(element());
  act(() => scheduledFrames.splice(0).forEach((frame) => frame(0)));
  return { rerender: () => view.rerender(element()) };
}
const scheduledFrames: FrameRequestCallback[] = [];
const press = (props: Props[], handler: string, ...args: unknown[]) =>
  act(() => (props.at(-1)?.[handler] as (...pressArgs: unknown[]) => void)(...args));
const swipeNext = () => press(recorded.board, 'onSwipeNext');
const pressWallButton = () => press(recorded.actionBar, 'onWallControlPress', 'button');
const wallButton = () => recorded.actionBar.at(-1)?.wallControl;
const shownAngle = () => recorded.headers.findLast((header) => !header.peek)?.angle;
const drive = () =>
  act(() => {
    enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: null });
    markDriveLive();
  });
const told = (call: unknown): Props => {
  const { uuid, angle, difficulty } = call as Climb;
  return { uuid, angle, difficulty };
};
const putUp = () => setCurrentClimb.mock.calls.map(([item]) => told((item as ClimbQueueItem).climb));

beforeEach(() => {
  vi.clearAllMocks();
  Object.values(recorded).forEach((calls) => calls.splice(0));
  scheduledFrames.splice(0);
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => scheduledFrames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.assign(queueState, { queue: [], currentClimbQueueItem: null });
  Object.assign(room, { active: OWN, gymBoards: [OWN], unreadAt: 0 });
  resetDriveModeForTests();
});
afterEach(cleanup);

/** Runs a case as it was before the rule, then with it, and returns what each recorded. */
function beforeAndAfter<Result>(run: (follows: boolean) => Result): Result {
  const before = run(false);
  cleanup();
  setCurrentClimb.mockClear();
  playNext.mockClear();
  resetDriveModeForTests();
  Object.assign(room, { active: OWN });
  Object.values(recorded).forEach((calls) => calls.splice(0));
  expect(run(true)).toEqual(before);
  return before;
}

describe('a preview that can go up on a wall', () => {
  it('puts up a climb that needs a bigger size of the climber’s own board at the angle it always did', () => {
    const recordedClimbs = beforeAndAfter((follows) => {
      open(BIGGER, follows);
      swipeNext();
      expect(shownAngle()).toBe(25);
      pressWallButton();
      return putUp();
    });
    expect(recordedClimbs).toEqual([{ uuid: 'set-at-50', angle: 25, difficulty: 'graded at 25' }]);
  });

  it('puts up the same climb on a swipe while driving', () => {
    const recordedClimbs = beforeAndAfter((follows) => {
      drive();
      open(BIGGER, follows);
      swipeNext();
      return putUp();
    });
    expect(recordedClimbs).toEqual([{ uuid: 'set-at-50', angle: 50, difficulty: 'graded at 50' }]);
  });

  it('puts up a similar climb tapped while driving at the angle its strip gave it', () => {
    const recordedClimbs = beforeAndAfter((follows) => {
      drive();
      open(BIGGER, follows);
      press(recorded.sections, 'onSimilarClimbPress', { ...listOn(BIGGER).second.climb, uuid: 'similar', angle: 60 });
      return putUp();
    });
    expect(recordedClimbs).toMatchObject([{ uuid: 'similar', angle: 60 }]);
  });

  it('puts up a climb on this gym’s other board at the angle it always did', () => {
    room.gymBoards = [OWN, HOMEWALL_BOARD];
    const recordedClimbs = beforeAndAfter((follows) => {
      open(HOMEWALL, follows);
      swipeNext();
      expect(shownAngle()).toBe(25);
      expect(wallButton()).toMatchObject({ state: 'put_on_wall' });
      pressWallButton();
      return putUp();
    });
    expect(recordedClimbs).toEqual([{ uuid: 'set-at-50', angle: 25, difficulty: 'graded at 25' }]);
  });
});

describe('a preview of a board that is nowhere here', () => {
  it('shows each climb at its own angle, and queues it as it always did', () => {
    const shown: unknown[] = [];
    const recordedClimbs = beforeAndAfter((follows) => {
      open(HOMEWALL, follows);
      swipeNext();
      shown.push(shownAngle());
      press(recorded.actionBar, 'onPlayNext');
      // ⋯ takes its Play next and Add to queue climb from here.
      const menu = recorded.actionsMenu.at(-1);
      return [...playNext.mock.calls.flat(), { item: { climb: menu?.queuedClimb ?? menu?.climb } }].map((added) =>
        told((added as { item: ClimbQueueItem }).item.climb),
      );
    });
    expect(shown).toEqual([25, 50]);
    const queued = { uuid: 'set-at-50', angle: 25, difficulty: 'graded at 25' };
    expect(recordedClimbs).toEqual([queued, queued]);
  });

  // A mixed list opened there, swiped on to a climb of this gym's Tension board:
  // that one can go up, and so can a similar climb tapped from it.
  it('puts up a climb of a third board, and one similar to it, as it always did', () => {
    const gymTension: OwnBoard = { ...OWN, uuid: 'gym-tension', boardType: 'tension', layoutId: 9 };
    room.gymBoards = [OWN, gymTension];
    const onTension = (uuid: string, angle: number) =>
      ({ uuid, name: '', frames: '', boardType: 'tension', layoutId: 9, angle, difficulty: '7A' }) as unknown as Climb;
    const recordedClimbs = beforeAndAfter((follows) => {
      open(HOMEWALL, follows, onTension('third', 50));
      swipeNext();
      expect(shownAngle()).toBe(50);
      pressWallButton();
      swipeNext();
      press(recorded.sections, 'onSimilarClimbPress', onTension('similar', 60));
      pressWallButton();
      return putUp();
    });
    expect(recordedClimbs).toMatchObject([
      { uuid: 'third', angle: 50 },
      { uuid: 'similar', angle: 60 },
    ]);
  });

  it('puts it up as it always did once the climber switches to its board', () => {
    const recordedClimbs = beforeAndAfter((follows) => {
      const view = open(HOMEWALL, follows);
      swipeNext();
      expect(shownAngle()).toBe(follows ? 50 : 25);
      expect(wallButton()).toMatchObject({ state: 'switch_board' });
      pressWallButton();
      expect(putUp()).toEqual([]);
      // The new board stands at 35, and the climb's grade there is still on its way.
      Object.assign(room, { active: HOMEWALL_BOARD, unreadAt: HOMEWALL_BOARD.angle });
      view.rerender();
      expect(shownAngle()).toBe(35);
      pressWallButton();
      return putUp();
    });
    expect(recordedClimbs).toEqual([{ uuid: 'set-at-50', angle: 25, difficulty: 'graded at 25' }]);
  });
});
