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
  segments: ['(tabs)', 'home'],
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
}));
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
    data: enabled && phone.myBoards ? { boards: phone.myBoards } : undefined,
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
}));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: calls.toast }) }));
vi.mock('../../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: calls.haptic }));
vi.mock('../../../../lib/error-reporting', () => ({ reportError: vi.fn() }));

import {
  closeHomeBoardSwitcher,
  getHomeBoardSwitcher,
  openHomeBoardSwitcher,
  resetHomeBoardSwitcher,
  type SwitcherQuestion,
} from '../home-board-switcher-store';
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
    segments: ['(tabs)', 'home'],
  });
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

  it('keeps a running session, as a pick in the board list does', async () => {
    phone.sessionId = 'session-1';
    await open();
    await tap(GARAGE);
    expect(calls.setActiveBoard).toHaveBeenCalledOnce();
    expect(calls.track).toHaveBeenCalledWith('Board Swap Completed', expect.objectContaining({ inSession: true }));
  });

  it('only closes on the board they’re on', async () => {
    await open();
    await tap(KILTER);
    expect(phase()).toBe('closing');
    expect(calls.haptic).toHaveBeenCalledOnce();
    expect(calls.setActiveBoard).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
    // Staying is a pick too: gym arrival leaves them on it.
    expect(calls.pick.mock.calls).toEqual([[KILTER]]);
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

// docs/product/gym-arrival.md
describe('when the app asks which board they are at', () => {
  const AT_FAR = { gymUuid: 'gym-2', gymName: 'Far' };
  const FITS = [board('far-1', AT_FAR), board('far-2', AT_FAR)];
  const place = { ...AT_FAR, boardUuid: null, latitude: null, longitude: null };
  const arrival = { outcome: 'ask', boards: FITS, evidence: 'box_and_gps', place, userId: 'me' };
  const ask = (host: SwitcherQuestion['host'] = 'home') => {
    phone.gymBoards = FITS;
    render(createElement(HomeBoardSwitcher, { host }));
    act(() => openHomeBoardSwitcher(KILTER, { arrival, host } as unknown as SwitcherQuestion));
    return act(async () => {});
  };
  const close = () => {
    act(() => shown().onClose());
    act(() => shown().onFullyDismissed());
  };

  it('leads with the boards that fit, then has their own', async () => {
    await ask();
    expect(shown()).toMatchObject({ isAsking: true, boards: { gym: { name: 'Far' } } });
    expect(shown().boards.gym?.boards.map(({ board: { uuid } }) => uuid)).toEqual(['far-1', 'far-2']);
    expect(shown().boards.own[0]).toMatchObject({ name: 'kilter', isCurrent: true });
    expect(calls.gymAsked).toHaveBeenLastCalledWith('gym-2');
  });

  it('goes on to Climbs with the pick, once the sheet is gone', async () => {
    await ask();
    await tap(FITS[1]);
    expect(calls.pick.mock.calls).toEqual([[expect.objectContaining({ uuid: 'far-2' })]]);
    expect(calls.navigate).not.toHaveBeenCalled();
    close();
    expect(calls.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(calls.dismissArrival).not.toHaveBeenCalled();
    expect(calls.track).toHaveBeenCalledWith('Gym Arrival Switched', { evidence: 'box_and_gps', surface: 'sheet' });
  });

  it('goes on to Climbs with the board they have too, which settles the visit and is no switch', async () => {
    await ask();
    await tap(KILTER);
    close();
    expect(calls.pick.mock.calls).toEqual([[KILTER]]);
    expect(calls.navigate).toHaveBeenCalledOnce();
    expect(calls.setActiveBoard).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
  });

  it('is a no for this visit when they close it without one, and stays there', async () => {
    await ask();
    close();
    expect(calls.dismissArrival).toHaveBeenCalledOnce();
    expect(calls.navigate).not.toHaveBeenCalled();
    expect(calls.track.mock.calls).toEqual([['Gym Arrival Dismissed', { evidence: 'box_and_gps', surface: 'sheet' }]]);
  });

  it('goes on to Climbs from the board list as well, and that is no “no”', async () => {
    await ask();
    act(() => shown().onOpenPicker());
    close();
    expect(calls.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
    expect(calls.dismissArrival).not.toHaveBeenCalled();
  });

  it('closes when a link opens another screen, which is no answer', async () => {
    const view = render(createElement(HomeBoardSwitcher, { host: 'home' }));
    act(() => openHomeBoardSwitcher(KILTER, { arrival, host: 'home' } as unknown as SwitcherQuestion));
    expect(phase()).toBe('open');
    phone.segments = ['(tabs)', 'climbs', '[climbUuid]'];
    // The same host in other words, so that it draws again.
    view.rerender(createElement(HomeBoardSwitcher));
    expect(shown().visible).toBe(false);
    close();
    expect(phase()).toBe('closed');
    expect(calls.dismissArrival).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
    expect(calls.navigate).not.toHaveBeenCalled();
  });

  it('leaves them on that screen when a pick was still on its way', async () => {
    let accept = (_accepted: boolean): void => {};
    phone.accepted = new Promise((resolve) => (accept = resolve));
    await ask();
    await tap(FITS[1]);
    act(() => closeHomeBoardSwitcher());
    await act(async () => accept(true));
    act(() => shown().onFullyDismissed());
    expect(calls.navigate).not.toHaveBeenCalled();
  });

  it('is drawn by the screen that asked, and the other one leaves it alone as it goes', async () => {
    const home = render(createElement(HomeBoardSwitcher));
    await ask('climbs');
    expect(shown()).toMatchObject({ visible: true, isAsking: true });
    home.unmount();
    expect(phase()).toBe('open');
  });
});

describe('the way to all boards', () => {
  const PICKER = [[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]];

  it('opens once the sheet is gone', async () => {
    await open();
    act(() => shown().onOpenPicker());
    expect(shown().visible).toBe(false);
    expect(calls.push).not.toHaveBeenCalled();
    act(() => shown().onFullyDismissed());
    expect(calls.push.mock.calls).toEqual(PICKER);
  });

  it('is dropped when the sheet is opened again on its way out', async () => {
    await open();
    act(() => shown().onOpenPicker());
    act(() => openHomeBoardSwitcher(KILTER));
    act(() => shown().onFullyDismissed());
    expect(shown().visible).toBe(true);
    act(() => shown().onClose());
    act(() => shown().onFullyDismissed());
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
    expect(calls.push).not.toHaveBeenCalled();
    act(() => shown().onFullyDismissed());
    expect(calls.push.mock.calls).toEqual([['/auth/login']]);
  });

  it('finds the gym of a board that was stored without it', async () => {
    await open({ ...KILTER, gymUuid: undefined });
    expect(calls.gymAsked).toHaveBeenLastCalledWith('gym-1');
  });
});
