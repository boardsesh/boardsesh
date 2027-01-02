// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  hasMore: false,
  credentials: 1,
  isSlowToClose: false,
}));
const calls = vi.hoisted(() => ({
  setActiveBoard: vi.fn(),
  adopt: vi.fn(),
  push: vi.fn(),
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

vi.mock('expo-router', () => ({ useRouter: () => ({ push: calls.push, navigate: vi.fn(), dismissTo: vi.fn() }) }));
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

const board = (uuid: string, more: Partial<UserBoard> = {}) =>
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
const KILTER = board('kilter', { gymUuid: 'gym-1', gymName: 'Blochaus' });
const MOON = board('moon', { gymUuid: 'gym-1', gymName: 'Blochaus', boardType: 'moonboard', layoutId: 3, sizeId: 1 });
const GARAGE = board('garage', { layoutId: 8, sizeId: 17, setIds: '26,27', angle: 35 });

const shown = () => sheet.props as HomeBoardSwitcherSheetViewProps;
const open = (anchor: UserBoard = KILTER) => {
  render(createElement(HomeBoardSwitcher));
  act(() => openHomeBoardSwitcher(anchor));
  return act(async () => {});
};
const tap = (target: UserBoard) => act(async () => shown().onSelect(target));
/** The sheet is gone, and the title has drawn. */
const settle = async () => {
  act(() => shown().onFullyDismissed());
  expect(calls.push).not.toHaveBeenCalled();
  await nextFrame();
  expect(calls.push).not.toHaveBeenCalled();
  await nextFrame();
};
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const phase = () => getHomeBoardSwitcher().phase;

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

it('mounts and asks for nothing until the pill is tapped, and unmounts once it is gone', async () => {
  render(createElement(HomeBoardSwitcher));
  expect(sheet.props).toBeNull();
  expect(calls.gymAsked).not.toHaveBeenCalled();
  cleanup();
  await open();
  expect(shown()).toMatchObject({ visible: true, note: null, error: null, isLoadingOwn: false });
  expect(calls.gymAsked).toHaveBeenLastCalledWith('gym-1');
  act(() => shown().onClose());
  expect(shown().visible).toBe(false);
  expect(phase()).toBe('closing');
  act(() => shown().onFullyDismissed());
  expect(phase()).toBe('closed');
});

it('closes with the screen', async () => {
  await open();
  cleanup();
  expect(phase()).toBe('closed');
});

describe('a tap on a board', () => {
  it('switches to it at the angle on its row, then closes', async () => {
    await open();
    expect(shown().boards.gym?.boards[1]).toMatchObject({ name: 'moon', angle: '25°' });
    await tap(MOON);
    expect(calls.setActiveBoard.mock.calls).toEqual([[{ ...MOON, angle: 25 }]]);
    expect(calls.track.mock.calls).toEqual([
      [
        'Board Swap Completed',
        {
          source: 'home_switcher',
          fromBoardUuid: 'kilter',
          toBoardUuid: 'moon',
          sameGym: true,
          sameConfig: false,
          hadBleLink: true,
          inSession: false,
        },
      ],
    ]);
    expect(calls.haptic).toHaveBeenCalledOnce();
    expect(calls.adopt).toHaveBeenCalledOnce();
    expect(phase()).toBe('closing');
    expect(calls.push).not.toHaveBeenCalled();
  });

  it('lets go of the board a climb was opened on', async () => {
    await open();
    await tap(MOON);
    expect(calls.clearOverride).toHaveBeenCalledOnce();
  });

  it('tells the crew about a move at the same gym, and only then', async () => {
    await open();
    await tap(MOON);
    expect(calls.tellCrew).not.toHaveBeenCalled();
    cleanup();
    phone.sessionId = 'session-1';
    await open();
    await tap(MOON);
    expect(calls.tellCrew.mock.calls).toEqual([['moonboard/3/1/1,20/25']]);
    expect(calls.track).toHaveBeenLastCalledWith('Board Swap Completed', expect.objectContaining({ inSession: true }));
    cleanup();
    await open();
    await tap(GARAGE);
    expect(calls.setActiveBoard).toHaveBeenCalledTimes(3);
    expect(calls.tellCrew).toHaveBeenCalledOnce();
  });

  it('tells the crew also when the board they leave was stored without its gym', async () => {
    const { gymUuid: _gymUuid, ...stored } = KILTER;
    phone.activeBoard = stored;
    phone.sessionId = 'session-1';
    await open(stored as UserBoard);
    await tap(MOON);
    expect(calls.tellCrew.mock.calls).toEqual([['moonboard/3/1/1,20/25']]);
    expect(calls.track).toHaveBeenLastCalledWith('Board Swap Completed', expect.objectContaining({ sameGym: true }));
  });

  it('says the new board to a screen reader once the sheet is gone', async () => {
    await open();
    await tap(MOON);
    expect(calls.announce).not.toHaveBeenCalled();
    act(() => shown().onFullyDismissed());
    expect(calls.announce.mock.calls).toEqual([['mobile.gymPicks.switchedTo moon']]);
  });

  it('only closes on the board they’re on', async () => {
    await open();
    await tap(KILTER);
    expect(phase()).toBe('closing');
    expect(calls.haptic).toHaveBeenCalledOnce();
    expect(calls.setActiveBoard).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
  });

  it('picks the board Home had only worked out', async () => {
    phone.activeBoard = null;
    await open();
    expect(shown().boards.gym?.boards[0].isCurrent).toBe(true);
    await tap(KILTER);
    expect(calls.setActiveBoard).toHaveBeenCalledOnce();
    expect(phase()).toBe('closing');
  });

  it('stays open and says so when it fails, until the next tap', async () => {
    phone.accepted = false;
    await open();
    await tap(GARAGE);
    expect(shown()).toMatchObject({
      visible: true,
      error: 'mobile.boardPresence.gymWalls.switchFailed garage',
    });
    expect(calls.toast).not.toHaveBeenCalled();
    phone.accepted = true;
    await tap(GARAGE);
    expect(shown().error).toBeNull();
    expect(phase()).toBe('closing');
  });

  it('says nothing about a switch that a sign-out dropped', async () => {
    let finish = (_accepted: boolean) => {};
    phone.accepted = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    await open();
    await tap(GARAGE);
    phone.credentials = 2;
    await act(async () => finish(false));
    expect(shown().error).toBeNull();
    expect(calls.toast).not.toHaveBeenCalled();
  });

  it('says so in a toast when the sheet was closed meanwhile', async () => {
    let finish = (_accepted: boolean) => {};
    phone.accepted = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    await open();
    await tap(GARAGE);
    await tap(MOON);
    act(() => shown().onClose());
    await act(async () => finish(false));
    expect(calls.setActiveBoard).toHaveBeenCalledOnce();
    expect(calls.toast).toHaveBeenCalledWith('mobile.boardPresence.gymWalls.switchFailed garage', 'error');
  });
});

describe('the way to all boards', () => {
  const PICKER = [[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]];

  it('opens once the sheet is gone and the title has drawn', async () => {
    await open();
    act(() => shown().onOpenPicker());
    expect(shown().visible).toBe(false);
    expect(calls.push).not.toHaveBeenCalled();
    await settle();
    expect(calls.push.mock.calls).toEqual(PICKER);
  });

  it('waits, with the title, for a sheet that iOS is slow to take away', async () => {
    phone.isSlowToClose = true;
    await open();
    act(() => shown().onOpenPicker());
    act(() => shown().onFullyDismissed());
    await nextFrame();
    await nextFrame();
    expect(phase()).toBe('closing');
    expect(calls.push).not.toHaveBeenCalled();
    act(() => untilGone.forEach((run) => run()));
    expect(phase()).toBe('closed');
    await nextFrame();
    await nextFrame();
    expect(calls.push.mock.calls).toEqual(PICKER);
  });

  it('opens nothing when Home went away, as on a sign-out, before a slow sheet did', async () => {
    phone.isSlowToClose = true;
    await open();
    act(() => shown().onOpenPicker());
    act(() => shown().onFullyDismissed());
    cleanup();
    act(() => untilGone.forEach((run) => run()));
    await nextFrame();
    await nextFrame();
    expect(phase()).toBe('closed');
    expect(calls.push).not.toHaveBeenCalled();
  });

  it('does not open over a sheet that was opened again right after', async () => {
    await open();
    act(() => shown().onOpenPicker());
    act(() => shown().onFullyDismissed());
    act(() => openHomeBoardSwitcher(KILTER));
    await nextFrame();
    await nextFrame();
    expect(calls.push).not.toHaveBeenCalled();
  });

  it('is dropped when the sheet is opened again on its way out', async () => {
    await open();
    act(() => shown().onOpenPicker());
    act(() => openHomeBoardSwitcher(KILTER));
    act(() => shown().onFullyDismissed());
    expect(shown().visible).toBe(true);
    act(() => shown().onClose());
    await settle();
    expect(calls.push).not.toHaveBeenCalled();
  });
});

describe('when the climber’s boards are not all there', () => {
  const own = () => shown().boards.own.map(({ board: { uuid } }) => uuid);

  it('leaves out a board type that is switched off', async () => {
    phone.myBoards = [GARAGE, MOON];
    phone.gymBoards = [];
    phone.hidden = 'moonboard';
    await open();
    expect(own()).toEqual(['kilter', 'garage']);
  });

  it('holds their place while they are read', async () => {
    Object.assign(phone, { myBoards: undefined, myBoardsState: { isLoading: true, isError: false, isFetching: true } });
    await open();
    expect(shown()).toMatchObject({ isLoadingOwn: true, note: null });
  });

  it('offers to try again when they could not be read, and shows that it does', async () => {
    Object.assign(phone, {
      myBoards: undefined,
      myBoardsState: { isLoading: false, isError: true, isFetching: false },
    });
    await open();
    expect(shown()).toMatchObject({ isLoadingOwn: false, note: { kind: 'failed' } });
    act(() => shown().onRetry());
    expect(calls.refetch).toHaveBeenCalledOnce();
    cleanup();
    phone.myBoardsState = { isLoading: false, isError: true, isFetching: true };
    await open();
    expect(shown()).toMatchObject({ isLoadingOwn: true, note: null });
  });

  it('lists the ones it has read before without a signal, and follows nothing', async () => {
    phone.isOffline = true;
    await open();
    expect(own()).toEqual(['garage']);
    expect(shown().note).toBeNull();
    await tap(GARAGE);
    expect(phase()).toBe('closing');
    expect(calls.adopt).not.toHaveBeenCalled();
  });

  it('lists the ones on this phone when it never read them', async () => {
    Object.assign(phone, { isOffline: true, myBoards: undefined, gymBoards: undefined, downloaded: [GARAGE, MOON] });
    await open();
    expect(own()).toEqual(['kilter', 'garage']);
    expect(shown().note).toEqual({ kind: 'downloaded', notice: 'pickerNotice' });
  });

  it('says when they come with none on this phone', async () => {
    Object.assign(phone, { isOffline: true, myBoards: undefined, gymBoards: undefined });
    await open();
    expect(own()).toEqual(['kilter']);
    expect(shown().note).toEqual({ kind: 'offline' });
  });

  it('points to more boards on the only one they have', async () => {
    Object.assign(phone, { activeBoard: GARAGE, myBoards: [GARAGE] });
    await open(GARAGE);
    expect(own()).toEqual(['garage']);
    expect(shown().note).toEqual({ kind: 'onlyOne' });
  });

  it('has this gym’s boards when signed out, and signs in once the sheet is gone', async () => {
    phone.isSignedIn = false;
    await open();
    expect(shown().boards.gym?.boards).toHaveLength(2);
    expect(shown()).toMatchObject({ isLoadingOwn: false, note: { kind: 'signedOut' } });
    act(() => shown().onSignIn());
    await settle();
    expect(calls.push.mock.calls).toEqual([['/auth/login']]);
  });

  it('says when there are more of them than it read', async () => {
    await open();
    expect(shown().hasMoreOwn).toBe(false);
    cleanup();
    phone.hasMore = true;
    await open();
    expect(shown().hasMoreOwn).toBe(true);
  });

  it('finds the gym of a board that was stored without it', async () => {
    await open({ ...KILTER, gymUuid: undefined });
    expect(calls.gymAsked).toHaveBeenLastCalledWith('gym-1');
  });
});
