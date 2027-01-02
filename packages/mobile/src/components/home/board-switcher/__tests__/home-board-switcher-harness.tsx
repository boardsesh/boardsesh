// Home's board sheet over everything it reads and calls, by hand. Import this before anything from the app: the
// mocks are set as it loads.

import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { HomeBoardSwitcherSheetViewProps } from '../HomeBoardSwitcherSheetView';

// The sheet's data and taps on the real switch and shortcut hooks, so what is bound and opened is what the app does.

const phone = vi.hoisted(() => ({
  activeBoard: null as object | null,
  myBoards: undefined as object[] | undefined,
  myBoardsState: { isLoading: false, isError: false, isFetching: false },
  gymBoards: [] as object[] | undefined,
  isOffline: false,
  downloaded: [] as object[],
  isSignedIn: true,
  sessionId: null as string | null,
  accepted: true as boolean | Promise<boolean>,
  hidden: '',
  segments: ['(tabs)', 'home'],
  hasMore: false,
  credentials: 1,
  isSlowToClose: false,
}));
const calls = vi.hoisted(() => ({
  setActiveBoard: vi.fn(),
  adopt: vi.fn(),
  push: vi.fn(),
  navigate: vi.fn(),
  dismissArrival: vi.fn(),
  pick: vi.fn(),
  track: vi.fn(),
  haptic: vi.fn(),
  toast: vi.fn(),
  refetch: vi.fn(),
  gymAsked: vi.fn(),
  announce: vi.fn(),
  tellCrew: vi.fn(),
  clearOverride: vi.fn(),
}));
/** What waits for a sheet that iOS is slow to take away. */
const untilGone = vi.hoisted(() => [] as (() => void)[]);
const sheet = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('expo-router', () => ({
  useRouter: () => ({ push: calls.push, navigate: calls.navigate, dismissTo: vi.fn() }),
}));
vi.mock('../../../../lib/see-through-screen', () => ({ useSegmentsInSight: () => phone.segments }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: { board: string }) => (values ? `${key} ${values.board}` : key) }),
}));
vi.mock('../HomeBoardSwitcherSheetView', () => ({
  HomeBoardSwitcherSheetView: (props: unknown) => {
    sheet.props = props;
    return null;
  },
}));
vi.mock('../../../../hooks/use-board-visibility', () => ({
  useIsBoardConfigVisible: () => (board: UserBoard) => board.boardType !== phone.hidden,
}));
vi.mock('../../../../lib/boards/board-angle-store', () => ({
  getStoredBoardAngles: () => Promise.resolve({ moon: 25 }),
  resolveBoardAngle: (board: UserBoard) => Promise.resolve(board.uuid === 'moon' ? 25 : board.angle),
}));
vi.mock('../../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: phone.activeBoard, isSuccess: true, isError: false, refetch: vi.fn() }),
  getActiveBoardWriteGeneration: () => 0,
  useSetActiveBoard: () => (board: object) => {
    calls.setActiveBoard(board);
    return Promise.resolve(phone.accepted);
  },
}));
vi.mock('../../../../lib/gym-arrival/arrival-store', () => ({
  dismissArrival: calls.dismissArrival,
  noteExplicitBoardPick: calls.pick,
}));
vi.mock('../../../../lib/board-discovery/use-adopt-found-board', () => ({ useAdoptFoundBoard: () => calls.adopt }));
vi.mock('../../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: (gymUuid: string | null) => {
    calls.gymAsked(gymUuid);
    return { data: gymUuid ? phone.gymBoards : undefined, isLoading: false };
  },
}));
vi.mock('../../../../lib/graphql/hooks/use-my-boards', () => ({
  useMyBoards: (_input: undefined, { enabled }: { enabled: boolean }) => ({
    ...phone.myBoardsState,
    data: enabled && phone.myBoards ? { boards: phone.myBoards, hasMore: phone.hasMore } : undefined,
    refetch: calls.refetch,
  }),
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({
    effectiveOffline: phone.isOffline,
    reason: phone.isOffline ? 'device_offline' : null,
  }),
}));
vi.mock('../../../../settings/offline-boards', () => ({ useOfflineBoards: () => phone.downloaded }));
vi.mock('../../../../offline/use-downloaded-scope-keys', () => ({
  useDownloadedScopeKeys: () => ({ data: ['kilter:8:17'] }),
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: phone.isSignedIn }) }));
vi.mock('../../../../providers/bluetooth-provider', () => ({
  useOptionalBluetoothContext: () => ({ isConnected: true }),
}));
vi.mock('../../../../providers/queue-provider', () => ({
  useQueueSessionControls: () => ({ sessionId: phone.sessionId }),
  useQueueActions: () => ({ setSessionBoardPath: calls.tellCrew }),
}));
vi.mock('../../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ clearBoardOverride: calls.clearOverride }),
}));
vi.mock('../../../../providers/sheet-presentation-provider', () => {
  const sheets = { whenGone: (run: () => void) => (phone.isSlowToClose ? void untilGone.push(run) : run()) };
  return { useSheetPresentation: () => sheets };
});
vi.mock('../../../../lib/announce-queued', () => ({ announceQueued: calls.announce }));
vi.mock('../../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => phone.credentials }));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: calls.toast }) }));
vi.mock('../../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: calls.haptic }));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: vi.fn() }));

import { getHomeBoardSwitcher, openHomeBoardSwitcher, resetHomeBoardSwitcher } from '../home-board-switcher-store';
import { HomeBoardSwitcher } from '../HomeBoardSwitcher';

export const board = (uuid: string, more: Partial<UserBoard> = {}) =>
  ({
    uuid,
    slug: uuid,
    name: uuid,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    gymUuid: null,
    ...more,
  }) as UserBoard;
export const KILTER = board('kilter', { gymUuid: 'gym-1', gymName: 'Blochaus' });
export const MOON = board('moon', {
  gymUuid: 'gym-1',
  gymName: 'Blochaus',
  boardType: 'moonboard',
  layoutId: 3,
  sizeId: 1,
});
export const GARAGE = board('garage', { layoutId: 8, sizeId: 17, setIds: '26,27', angle: 35 });

export const shown = () => sheet.props as HomeBoardSwitcherSheetViewProps;
export const open = (anchor: UserBoard = KILTER) => {
  render(createElement(HomeBoardSwitcher));
  act(() => openHomeBoardSwitcher(anchor));
  return act(async () => {});
};
export const tap = (target: UserBoard) => act(async () => shown().onSelect(target));
/** The sheet is gone, and the title has drawn. */
export const settle = async () => {
  act(() => shown().onFullyDismissed());
  expect(calls.push).not.toHaveBeenCalled();
  await nextFrame();
  expect(calls.push).not.toHaveBeenCalled();
  await nextFrame();
};
export const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
export const phase = () => getHomeBoardSwitcher().phase;

export function setUpHomeBoardSwitcher(): void {
  beforeEach(() => {
    Object.assign(phone, {
      activeBoard: KILTER,
      myBoards: [KILTER, GARAGE],
      myBoardsState: { isLoading: false, isError: false, isFetching: false },
      gymBoards: [KILTER, MOON],
      isOffline: false,
      downloaded: [],
      isSignedIn: true,
      sessionId: null,
      accepted: true,
      hidden: '',
      segments: ['(tabs)', 'home'],
      hasMore: false,
      credentials: 1,
      isSlowToClose: false,
    });
    untilGone.length = 0;
    sheet.props = null;
  });
  afterEach(() => {
    cleanup();
    resetHomeBoardSwitcher();
    vi.clearAllMocks();
  });
}

export { calls, phone, sheet, untilGone };
