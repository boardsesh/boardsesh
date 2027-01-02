// @vitest-environment jsdom
// The picker as Home's pill opens it: this gym's boards in a row on top, each board shown once in the whole picker,
// and a pick that goes back to Home.
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardCardMenu } from '../../../src/components/board-discovery/BoardDiscoveryCardView';
import type { GymRowBoard } from '../../../src/components/board-discovery/GymBoardCovers';

type Children = { children?: ReactNode };
type Item = { key: string };
type CoversProps = {
  boards: GymRowBoard[];
  menu?: BoardCardMenu;
  menuKeys?: ReadonlySet<string>;
  isLoading: boolean;
  onSelect: (board: UserBoard, position: number) => void;
};
type InRangeProps = { view: { content: { kind: string; gymName?: string; rows?: Item[] } } };

const taps = vi.hoisted(() => ({
  push: vi.fn(),
  dismissTo: vi.fn(),
  track: vi.fn(),
  setActiveBoard: vi.fn(async () => {}),
  tellCrew: vi.fn(),
  retry: vi.fn(),
  clearBoardOverride: vi.fn(),
}));
const state = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  isOffline: false,
  myBoardsAre: 'loaded' as 'loaded' | 'loading' | 'failed',
  activeBoard: null as unknown,
  myBoards: [] as unknown[],
  nearbyBoards: [] as unknown[],
  gymBoards: undefined as unknown[] | undefined,
}));
const drawn = vi.hoisted(() => ({
  covers: null as unknown,
  inRange: null as unknown,
  rows: [] as { key: string }[],
  nearby: [] as { key: string }[],
}));

vi.mock('react-native', async () => (await import('../../../test/picker-react-native')).pickerReactNative);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: [] }) }));
vi.mock('@boardsesh/offline-sync', () => ({
  getDownloadedScopeKeys: vi.fn(async () => []),
  offlineBoardKeyForBoard: () => 'scope',
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: taps.push, dismissTo: taps.dismissTo }),
  useLocalSearchParams: () => state.params,
  useIsFocused: () => true,
  useNavigation: () => ({ setOptions: vi.fn() }),
}));

vi.mock('../../../src/components/board-discovery/GymBoardCovers', () => ({
  GymBoardCovers: (props: CoversProps) => {
    drawn.covers = props;
    return createElement('div', { 'data-testid': 'gym-row' });
  },
}));
vi.mock('../../../src/components/board-discovery/InRangeSection', () => ({
  InRangeSection: (props: InRangeProps) => {
    drawn.inRange = props;
    return null;
  },
}));
vi.mock('../../../src/components/board-discovery/BoardRowList', () => ({
  BoardRowList: ({ items }: { items: Item[] }) => {
    drawn.rows = items;
    return createElement('div', { 'data-testid': 'your-boards' });
  },
}));
vi.mock('../../../src/components/board-discovery/BoardCarousel', () => ({
  BoardCarousel: ({ items }: { items: Item[] }) => {
    drawn.nearby = items;
    return null;
  },
}));
vi.mock('../../../src/components/board-discovery/NearbyReservedSlot', () => ({
  NearbyReservedSlot: ({ children }: Children) => children,
}));
vi.mock('../../../src/components/board-discovery/use-picker-board-scan', () => ({
  usePickerBoardScan: () => ({
    phase: 'hidden',
    rows: [],
    lookup: 'none',
    listenedLongEnough: () => true,
    start: vi.fn(),
    stop: vi.fn(),
    openSettings: vi.fn(),
    retryLookup: vi.fn(),
  }),
}));
vi.mock('../../../src/components/board-discovery/use-in-range-location-hint', () => ({
  useInRangeLocationHint: () => null,
}));
vi.mock('../../../src/components/board-discovery/AddBoardMenu', () => ({ AddBoardMenu: () => null }));
vi.mock('../../../src/components/board-discovery/AddBoardButton', () => ({ AddBoardButton: () => null }));
vi.mock('../../../src/components/board-discovery/DiscoveryBoardArt', () => ({ DiscoveryBoardArt: () => null }));
vi.mock('../../../src/components/board-discovery/FirstBoardChoice', () => ({ FirstBoardChoice: () => null }));
vi.mock('../../../src/components/board-discovery/BoardDetailSheet', () => ({ BoardDetailSheet: () => null }));
vi.mock('../../../src/components/location/LocationAskCard', () => ({ LocationAskCard: () => null }));
vi.mock('../../../src/components/offline/OfflineCatalogCta', () => ({ OfflineCatalogCta: () => null }));
vi.mock('../../../src/components/report-problem/ReportReviewSheet', () => ({ ReportReviewSheet: () => null }));
vi.mock('../../../src/components/report-problem/use-report-problem', () => ({
  useReportProblemHost: () => ({ openReport: vi.fn(), sheet: null }),
}));
vi.mock('../../../src/components/ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  ShelfSection: ({ title, testID, children }: Children & { title: string; testID?: string }) =>
    createElement('section', { 'aria-label': title, 'data-testid': testID }, children),
}));
vi.mock('../../../src/components/AccessibleTextInput', () => ({ AccessibleTextInput: () => null }));
vi.mock('../../../src/components/ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('progress'),
}));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../../src/components/EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../src/components/PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../../src/components/Text', () => ({ Text: () => null }));
vi.mock('../../../src/components/TextAction', () => ({ TextAction: () => null, textActionOverhang: () => ({}) }));

vi.mock('../../../src/lib/spray/use-spray-import-progress', () => ({
  useSprayImportProgress: (boards: unknown[]) => ({ boards, stale: false, unfinishedWallUuids: new Set<string>() }),
}));
vi.mock('../../../src/lib/boards/pending-board-recognition', () => ({
  setPendingBoardRecognition: vi.fn(),
  clearPendingBoardRecognition: vi.fn(),
  consumePendingBoardRecognition: vi.fn(async () => {}),
}));
vi.mock('../../../src/lib/boards/use-friend-board-action', () => ({
  useFriendBoardAction: () => ({ onPress: vi.fn(), sheet: null }),
}));
vi.mock('../../../src/lib/graphql/hooks/use-friends-boards', () => ({
  useFriendsBoardsShelf: () => ({ data: undefined }),
}));
vi.mock('../../../src/lib/graphql/hooks', () => {
  const mutation = () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false });
  return {
    useBoard: () => ({ data: undefined, isFetching: false }),
    useGymBoards: (gymUuid: string | null) => ({
      data: gymUuid ? state.gymBoards : undefined,
      isLoading: gymUuid !== null && !state.gymBoards,
      isPlaceholderData: false,
      isFetching: false,
    }),
    useMyBoards: () => ({
      data: state.isOffline || state.myBoardsAre !== 'loaded' ? undefined : { boards: state.myBoards },
      isLoading: state.myBoardsAre === 'loading',
      isError: state.myBoardsAre === 'failed',
      isRefetching: false,
      refetch: taps.retry,
    }),
    useNearbyBoards: () => ({ data: { boards: state.nearbyBoards }, isLoading: false }),
    useProfile: () => ({ data: { id: 'me' } }),
    useDeleteBoard: mutation,
    useUnfollowBoard: mutation,
    useLinkBoardToGym: mutation,
    useDetachBoardFromGym: mutation,
    usePinBoard: mutation,
  };
});
vi.mock('../../../src/lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: state.activeBoard }),
  useSetActiveBoard: () => taps.setActiveBoard,
  useClearActiveBoardIfCurrentGeneration: () => vi.fn(),
  useSetActiveBoardIfCurrentGeneration: () => vi.fn(),
  getActiveBoardWriteGeneration: () => 0,
}));
vi.mock('../../../src/lib/board-discovery/use-adopt-found-board', () => ({
  useAdoptFoundBoard: () => vi.fn(async () => undefined),
  useWillFollowFoundBoard: () => () => false,
}));
vi.mock('../../../src/lib/use-device-location', () => ({
  useDeviceLocation: () => ({
    status: 'granted',
    permission: 'granted',
    permissionChecked: true,
    coords: { latitude: 1, longitude: 2 },
    request: vi.fn(),
    requestIfAllowed: vi.fn(async () => {}),
    refresh: vi.fn(async () => false),
  }),
}));
vi.mock('../../../src/lib/integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: () => ({ data: [] }),
}));
vi.mock('../../../src/lib/onboarding/link-step-answered', () => ({ hasAnsweredLinkStep: vi.fn(async () => false) }));
vi.mock('../../../src/lib/onboarding/onboarding-storage', () => ({ setBoardRevealTipPending: vi.fn(async () => {}) }));
vi.mock('../../../src/lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../src/lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../src/lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: state.isOffline, reason: state.isOffline ? 'device_offline' : null }),
}));
vi.mock('../../../src/hooks/use-is-offline', () => ({ useIsOffline: () => state.isOffline }));
vi.mock('../../../src/hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'me', isLoading: false }),
}));
vi.mock('../../../src/hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../src/providers/queue-provider', () => ({
  useQueueActions: () => ({ clearSession: vi.fn(async () => {}) }),
  useQueueSessionControls: () => ({ sessionId: null }),
}));
vi.mock('../../../src/providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ clearBoardOverride: taps.clearBoardOverride }),
}));
vi.mock('../../../src/providers/use-session-board-broadcast', () => ({
  useSessionBoardBroadcast: () => taps.tellCrew,
}));
vi.mock('../../../src/lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true, refreshAuthState: vi.fn() }),
}));
vi.mock('../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../src/providers/dialog-provider', () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ brandColors: {}, systemColors: {} }),
}));
vi.mock('../../../src/providers/feature-flags-provider', () => ({
  useDirectoryReportsEnabled: () => false,
  useFeatureFlagsResolved: () => true,
  useFeatureFlag: () => false,
  useOfflineDownloadsEnabled: () => true,
  usePickerAutoScanEnabled: () => true,
  useAddBoardWizardEnabled: () => false,
}));
vi.mock('../../../src/settings', () => ({
  useOfflineBoards: () => [],
  useSetting: () => [[], vi.fn()],
  forgetOfflineBoard: vi.fn(),
  offlineBoardKeyForBoard: () => 'scope',
}));
vi.mock('../../../src/offline/use-confirm-board-download', () => ({
  useConfirmBoardDownload: () => ({ confirmAndDownload: vi.fn(async () => true), armWithoutConfirm: vi.fn() }),
}));
vi.mock('../../../src/offline/use-downloaded-scope-keys', () => ({ useDownloadedScopeKeys: () => ({ data: [] }) }));
vi.mock('../../../src/offline/use-offline-catalog-state', () => ({ useOfflineCatalogState: () => null }));
vi.mock('../../../src/offline/use-remember-downloaded-boards', () => ({ useRememberDownloadedBoards: vi.fn() }));

const { default: BoardSelection } = await import('../index');
const { notePickerQuestionShown, wasPickerQuestionShown } = await import('../../../src/lib/boards/picker-question');
const { keepLoadedRowBoards } = await import('../../../src/lib/boards/picker-gym-row-params');

const AT_CRUX = { gymUuid: 'crux', gymName: 'Crux' };
const board = (uuid: string, name: string, more: Partial<UserBoard> = {}): UserBoard =>
  ({
    uuid,
    name,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    isAngleAdjustable: true,
    ownerId: 'someone-else',
    isOwned: false,
    ...more,
  }) as UserBoard;
const KILTER = board('kilter', 'Kilter', AT_CRUX);
const MOON = board('moon', 'MoonBoard', AT_CRUX);
const TENSION = board('tension', 'Tension', AT_CRUX);
const GARAGE = board('garage', 'Garage', { ownerId: 'me', isOwned: true });
const FAR = board('far', 'The far one', { gymUuid: 'far-gym', gymName: 'Far gym' });

const coversProps = () => drawn.covers as CoversProps | null;
const coverUuids = () => coversProps()?.boards.map(({ cover }) => cover.board.uuid);
const keys = (items: Item[]) => items.map(({ key }) => key);
const inRangeContent = () => (drawn.inRange as InRangeProps | null)?.view.content;
const show = () => render(createElement(BoardSelection));

beforeEach(() => {
  state.params = { returnTo: '/(tabs)/home', rowGym: 'crux', rowBoards: 'kilter' };
  state.isOffline = false;
  state.myBoardsAre = 'loaded';
  state.activeBoard = KILTER;
  state.myBoards = [GARAGE, KILTER, MOON];
  state.nearbyBoards = [TENSION, FAR];
  state.gymBoards = [KILTER, MOON, TENSION];
  Object.assign(drawn, { covers: null, inRange: null, rows: [], nearby: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('leads with this gym’s boards, above everything that can answer late', () => {
  show();
  expect(coverUuids()).toEqual(['kilter', 'moon', 'tension']);
  const isBefore = screen.getByTestId('gym-row').compareDocumentPosition(screen.getByTestId('your-boards'));
  expect(isBefore & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('shows each board once: not again in At Crux, Your boards or Near you', () => {
  show();
  expect(inRangeContent()).toEqual({ kind: 'none' });
  expect(keys(drawn.rows)).toEqual(['garage']);
  expect(keys(drawn.nearby)).toEqual(['far']);
});

it('goes back to Home after a pick, which counts as one from the row', async () => {
  show();
  act(() => coversProps()?.onSelect(MOON, 1));
  await waitFor(() => expect(taps.dismissTo.mock.calls).toEqual([['/(tabs)/home']]));
  expect(taps.setActiveBoard).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'moon' }));
  expect(taps.track).toHaveBeenCalledWith(
    'Board Picker Selection Completed',
    expect.objectContaining({ pickSource: 'gym_walls', section: 'gym_row', position: 1 }),
  );
});

it('lets go of a climb’s board and tells the crew, as a move inside the gym does elsewhere', async () => {
  show();
  act(() => coversProps()?.onSelect(MOON, 1));
  await waitFor(() => expect(taps.tellCrew).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'moon' })));
  expect(taps.clearBoardOverride).toHaveBeenCalledOnce();
});

it('has the same menu on a cover as on a row, for the boards that are the climber’s', async () => {
  show();
  const { menu, menuKeys, boards } = coversProps() ?? {};
  expect(menu?.capabilities).toMatchObject({ canPin: true, canOpenDetails: true, canManage: true });
  expect(boards?.map(({ item }) => menuKeys?.has(item.key))).toEqual([true, true, false]);

  act(() => menu?.onAction(boards![1].item, 'edit', 'menu_button'));
  expect(taps.push).not.toHaveBeenCalled(); // Not theirs to edit.
  const mine = { ...boards![1].item, canEdit: true };
  act(() => menu?.onAction(mine, 'edit', 'menu_button'));
  expect(taps.push).toHaveBeenCalledWith({ pathname: '/boards/edit', params: { boardUuid: 'moon' } });
  expect(taps.track).toHaveBeenCalledWith('Board Card Action', {
    action: 'edit',
    via: 'menu_button',
    section: 'gym_row',
  });
  act(() => menu?.onAction(mine, 'climb_here', 'long_press'));
  await waitFor(() => expect(taps.setActiveBoard).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'moon' })));
});

it('has no row when something else opened it: the boards are where they always were', () => {
  state.params = {};
  show();
  expect(coversProps()).toBeNull();
  expect(inRangeContent()).toMatchObject({ kind: 'at_gym', gymName: 'Crux' });
});

it('has no row at a gym with one board', () => {
  state.myBoards = [GARAGE, KILTER];
  state.gymBoards = [KILTER];
  show();
  expect(coversProps()).toBeNull();
  expect(keys(drawn.rows)).toContain('garage');
});

it('has no row without a signal: that list is the boards on this phone', () => {
  state.isOffline = true;
  show();
  expect(coversProps()).toBeNull();
});

it('asks “Which board?” with the board that fits at a gym with one, and goes on to Climbs after a pick', async () => {
  state.params = { returnTo: '/(tabs)/climbs', rowGym: 'crux', rowBoards: 'tension', rowAsks: '7' };
  state.activeBoard = FAR;
  state.myBoards = [GARAGE, FAR];
  state.gymBoards = undefined;
  keepLoadedRowBoards([TENSION]);
  show();
  expect(coverUuids()).toEqual(['tension']);
  act(() => coversProps()?.onSelect(TENSION, 0));
  await waitFor(() => expect(taps.dismissTo.mock.calls).toEqual([['/(tabs)/climbs']]));
  expect(taps.setActiveBoard).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'tension' }));
});

describe('“Which board?” before the climber’s own boards are in', () => {
  const YOUR_BOARDS = 'mobile.discovery.yourBoardsTitle';
  beforeEach(() => {
    notePickerQuestionShown('an earlier one');
    state.params = { returnTo: '/(tabs)/climbs', rowGym: 'crux', rowBoards: 'moon,tension', rowAsks: '7' };
    state.activeBoard = FAR;
    state.gymBoards = undefined;
    keepLoadedRowBoards([TENSION, MOON]);
  });

  it('has the row at once, where only Your boards still loads, and the same row when they are in', () => {
    state.myBoardsAre = 'loading';
    const { rerender } = show();
    expect(coverUuids()).toEqual(['moon', 'tension']);
    expect(wasPickerQuestionShown('7')).toBe(true);
    expect(screen.getByRole('region', { name: YOUR_BOARDS }).querySelectorAll('progress')).toHaveLength(1);
    expect(screen.queryByTestId('your-boards')).toBeNull();
    const row = screen.getByTestId('gym-row');
    state.myBoardsAre = 'loaded';
    rerender(createElement(BoardSelection));
    expect(screen.getByTestId('gym-row')).toBe(row);
    expect(document.querySelector('progress')).toBeNull();
    expect(keys(drawn.rows)).toContain('garage');
  });

  it('keeps the row when they can’t be had, with Retry in their place, and a pick there still counts', async () => {
    state.myBoardsAre = 'failed';
    show();
    expect(coverUuids()).toEqual(['moon', 'tension']);
    expect(wasPickerQuestionShown('7')).toBe(true);
    act(() =>
      within(screen.getByRole('region', { name: YOUR_BOARDS }))
        .getByText('mobile.errorRetry')
        .click(),
    );
    expect(taps.retry).toHaveBeenCalledOnce();
    act(() => coversProps()?.onSelect(MOON, 0));
    await waitFor(() => expect(taps.setActiveBoard).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'moon' })));
  });

  it('is not on screen without a signal', () => {
    state.isOffline = true;
    show();
    expect(coversProps()).toBeNull();
    expect(wasPickerQuestionShown('7')).toBe(false);
  });

  it.each(['loading', 'failed'] as const)('leaves Home’s picker as it was: no row while they are %s', (myBoardsAre) => {
    Object.assign(state, { myBoardsAre, params: { returnTo: '/(tabs)/home', rowGym: 'crux', rowBoards: 'moon' } });
    show();
    expect(coversProps()).toBeNull();
    expect(screen.queryByTestId('picker-your-boards-pending')).toBeNull();
  });
});
