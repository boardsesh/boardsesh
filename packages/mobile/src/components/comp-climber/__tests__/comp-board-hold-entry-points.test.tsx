// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { createElement, Fragment, type ReactNode } from 'react';
import { BoardPresenceCurrentContext } from '@boardsesh/board-presence-react';
import type { UserBoard } from '@boardsesh/shared-schema';
import { ClimbBoardConnectContext, type ClimbBoardConnectValue } from '../../../lib/boards/climb-board-connect-context';
import type { CompWallSnapshot } from '../../play-drawer/wall-control-comp';

// Every path in the app that lights or takes a board, × who is looking, × the
// comp's phase (epic #8916, slice 7). The one rule: a climber who is not the
// comp's staff cannot take the comp board while a category is live and it is
// not a break; staff and the comp's lighting device always can; with the flag
// off nothing changes. A held path lands on the Comp sheet and lights nothing.
//
// The comp runtime works out each row's answer with the real rule
// (`useCompBoardGate`: the board's snapshot, the viewer's role on the comp and
// this phone's lighting mark) and publishes it through the real store; each
// path then runs its real handler.

const BOARD = 'board-comp';
const COMP = 'comp-winter';
const GYM = 'gym-sandbox';

type Fake = ReturnType<typeof makeBluetooth>;
const ctrl = vi.hoisted(() => ({
  flagEnabled: true,
  snapshot: null as CompWallSnapshot | null,
  viewerRole: null as string | null,
  lightingCompUuid: null as string | null,
  bluetooth: null as Fake | null,
  activeBoard: { uuid: 'board-comp' } as Partial<UserBoard>,
  climbBoardConnect: null as ClimbBoardConnectValue | null,
  scrubberProps: null as { onConnect?: () => void; takeVirtualWall?: () => void } | null,
  emptyStateConnect: null as (() => void) | null,
}));
const sheet = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('../../../lib/comps/comp-sheet-store', () => ({ requestCompSheet: sheet }));
vi.mock('../../../providers/bluetooth-provider', () => ({ useOptionalBluetoothContext: () => ctrl.bluetooth }));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () => ({ status: 'inactive', isAvailable: null, driverStatus: 'checking' }),
  useOptionalQuantumBluetoothActions: () => null,
}));
vi.mock('../../../providers/board-presence-provider', () => ({ useBoardPresenceControls: () => ({ boardId: null }) }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueSessionControls: () => ({ isSessionWallLit: false, sessionId: null, sessionMemberUserIds: new Set() }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn(), capture: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({
  hapticLight: vi.fn(),
  hapticMedium: vi.fn(),
  hapticSelection: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticWarning: vi.fn(),
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../lib/ble/use-ble-frame-writer', () => ({ useBleFrameWriter: () => {} }));
vi.mock('../../../lib/spray/use-spray-wall-leds-enabled', () => ({ useSprayWallLedsEnabled: () => false }));
vi.mock('../../../lib/comps/use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => ctrl.flagEnabled }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: ctrl.activeBoard }) }));
// The row's inputs to the real rule: the board's snapshot, heard live from the stream.
vi.mock('../../../lib/comps/use-board-comp-watch', () => ({
  useBoardCompWatch: () => ({ snapshot: ctrl.snapshot, settled: true, fresh: true }),
}));
vi.mock('../../../lib/comps/use-gym-comps', () => ({
  useGymComps: () => ({ hasData: true, settled: true, comps: [{ uuid: COMP, viewerRole: ctrl.viewerRole }] }),
}));
vi.mock('../../../lib/comps/comp-lighting-device', () => ({ useLightingCompUuid: () => ctrl.lightingCompUuid }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../board-presence/wall-kiosk/WallScrubberView', () => ({
  WallScrubberView: (props: { onConnect?: () => void; takeVirtualWall?: () => void }) => {
    ctrl.scrubberProps = props;
    return null;
  },
}));
vi.mock('../../EmptyState', () => ({ EmptyState: (props: { actions?: ReactNode }) => props.actions ?? null }));
vi.mock('../../Button', () => ({
  Button: (props: { onPress: () => void }) => {
    ctrl.emptyStateConnect = props.onPress;
    return null;
  },
}));

import { resetCompBoardHoldStore } from '../../../lib/comps/comp-board-hold';
import { CompBoardHoldRuntime } from '../CompBoardHoldRuntime';
import { useLightbulbControl, type LightbulbSurface } from '../../ble/use-lightbulb-control';
import { useAuthoringWallControl } from '../../create-climb/use-authoring-wall-control';
import { startDrive } from '../../play-drawer/drive-runner';
import { resetDriveModeForTests } from '../../play-drawer/drive-mode-store';
import { useCompWallControl } from '../../play-drawer/use-comp-wall-control';
import { useWallControl, type WallControlRunners } from '../../play-drawer/use-wall-control';
import { EMPTY_WALL_CONTROL, type WallControlModel } from '../../play-drawer/wall-control';
import { reconnectFromNotification } from '../../../lib/live-activity/notification-reconnect';
import { WallScrubber } from '../../board-presence/wall-kiosk/WallScrubber';
import { WallEmptyState } from '../../board-presence/WallEmptyState';
import { CrewHolderSuspicionSync } from '../../../providers/crew-holder-suspicion';

function makeBluetooth(over: Record<string, unknown> = {}) {
  return {
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    isConnected: false,
    lastLocalHolderUserId: null,
    loading: false,
    connect: vi.fn().mockResolvedValue(true),
    connectAfterBoardSwitch: vi.fn().mockResolvedValue(true),
    hasRememberedDeviceForBoard: vi.fn(() => false),
    disconnect: vi.fn().mockResolvedValue(undefined),
    armUndoWallChangeToast: vi.fn(),
    reconnectSerialForCurrentBoard: null,
    reconnectDeviceIdForCurrentBoard: null,
    ledless: false,
    wallDevice: false,
    virtualWallHeld: false,
    wallHeldByOtherUser: false,
    canDriveWall: false,
    takeVirtualWall: vi.fn(),
    releaseVirtualWall: vi.fn(),
    reassertWall: vi.fn(),
    sendFramesToBoard: vi.fn(),
    invalidateWallState: vi.fn(),
    ...over,
  };
}

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(
    ClimbBoardConnectContext.Provider,
    { value: ctrl.climbBoardConnect },
    createElement(
      BoardPresenceCurrentContext.Provider,
      { value: undefined },
      createElement(Fragment, null, createElement(CrewHolderSuspicionSync), children),
    ),
  );

const flush = () => act(async () => {});

/** Did the path light (or take) the board, or land on the Comp sheet? */
type Outcome = 'lit' | 'comp_sheet' | `lit=${boolean} sheet=${boolean}`;
function outcomeOf(lit: boolean): Outcome {
  const opened = sheet.mock.calls.length > 0;
  if (lit && !opened) {
    return 'lit';
  }
  if (!lit && opened) {
    return 'comp_sheet';
  }
  return `lit=${lit} sheet=${opened}`;
}

async function bulb(surface: LightbulbSurface): Promise<boolean> {
  const bluetooth = ctrl.bluetooth as Fake;
  const { result } = renderHook(() => useLightbulbControl({ surface }), { wrapper });
  act(() => result.current.onPress());
  await flush();
  return bluetooth.connect.mock.calls.length > 0;
}

const CONNECT_MODEL: WallControlModel = { ...EMPTY_WALL_CONTROL, state: 'connect', tapAction: 'connect' };
const SELF_MODEL = { swipeAction: 'drive', holder: 'self', state: 'lit' } as const;

const ENTRY_POINTS: Array<[string, () => Promise<boolean>]> = [
  [
    'wall button',
    async () => {
      const light = vi.fn(() => true);
      const runners = { light, toggle: vi.fn(), moveToBoard: vi.fn() } as unknown as WallControlRunners;
      const { result } = renderHook(() =>
        useWallControl({
          model: useCompWallControl(CONNECT_MODEL, BOARD),
          runners,
          climbUuid: 'climb-1',
          playerOpen: true,
          visible: true,
          linked: false,
        }),
      );
      act(() => result.current.press('button'));
      return light.mock.calls.length > 0;
    },
  ],
  ['toolbar bulb', () => bulb('toolbar')],
  ['header bulb', () => bulb('header_pill')],
  ['app bar bulb', () => bulb('app_bar')],
  ['board control indicator', () => bulb('board_control_indicator')],
  [
    'first connect card',
    async () => {
      const { result } = renderHook(() => useLightbulbControl({ surface: 'first_connect_card' }), { wrapper });
      return act(() => result.current.connect());
    },
  ],
  [
    'take a wall with no lights',
    async () => {
      ctrl.bluetooth = makeBluetooth({ ledless: true });
      const { result } = renderHook(() => useLightbulbControl({ surface: 'toolbar' }), { wrapper });
      act(() => result.current.onPress());
      return (ctrl.bluetooth as Fake).takeVirtualWall.mock.calls.length > 0;
    },
  ],
  [
    'Put on {board}',
    async () => {
      const board = { uuid: BOARD, boardType: 'kilter', hasLeds: true } as UserBoard;
      ctrl.climbBoardConnect = { moveToClimbBoard: vi.fn().mockResolvedValue({ kind: 'switched', board }) };
      const { result } = renderHook(() => useLightbulbControl({ surface: 'play_drawer' }), { wrapper });
      await act(() => result.current.moveToClimbBoard('move_to_board'));
      return (ctrl.bluetooth as Fake).connectAfterBoardSwitch.mock.calls.length > 0;
    },
  ],
  [
    'create climb light-up',
    async () => {
      const { result } = renderHook(() =>
        useAuthoringWallControl({
          board: { boardName: 'kilter', layoutId: 1, sizeId: 10 },
          savedClimb: null,
          savedTargetCurrent: false,
          saveInFlightRef: { current: false },
          isValid: true,
          prepareClimb: () => null,
          commitClimb: () => {},
          editSizeMismatch: false,
          handedOff: false,
          holdsJson: '{}',
          currentFrameBleString: () => 'frames',
          playback: { isPlaying: false, currentFrameString: null },
          draftKey: 'draft',
        }),
      );
      act(() => void result.current.onPress());
      return (ctrl.bluetooth as Fake).connect.mock.calls.length > 0;
    },
  ],
  [
    'swipe to drive',
    async () => {
      const relight = vi.fn();
      const outcome = startDrive({
        model: SELF_MODEL,
        wallHeldByOtherUser: false,
        sessionId: null,
        startedBy: 'swipe',
        committing: false,
        commit: () => true,
        connected: true,
        connect: vi.fn().mockResolvedValue(true),
        relight,
      });
      return outcome === 'started' && relight.mock.calls.length > 0;
    },
  ],
  [
    'Android notification reconnect',
    async () => {
      reconnectFromNotification(ctrl.bluetooth as Fake);
      return (ctrl.bluetooth as Fake).connect.mock.calls.length > 0;
    },
  ],
  [
    'wall display connect',
    async () => {
      render(createElement(WallScrubber, { preview: {} as never }));
      act(() => ctrl.scrubberProps?.onConnect?.());
      return (ctrl.bluetooth as Fake).connect.mock.calls.length > 0;
    },
  ],
  [
    'wall display take the wall',
    async () => {
      render(createElement(WallScrubber, { preview: {} as never }));
      act(() => ctrl.scrubberProps?.takeVirtualWall?.());
      return (ctrl.bluetooth as Fake).takeVirtualWall.mock.calls.length > 0;
    },
  ],
  [
    'wall display empty state',
    async () => {
      render(createElement(WallEmptyState));
      act(() => ctrl.emptyStateConnect?.());
      return (ctrl.bluetooth as Fake).connect.mock.calls.length > 0;
    },
  ],
];

function snapshot(phase: CompWallSnapshot['phase'], status: 'live' | 'paused'): CompWallSnapshot {
  return { phase, comp: { uuid: COMP, gymUuid: GYM, boardUuid: BOARD, categories: [{ status }] } };
}

const PHASES: Array<[string, CompWallSnapshot | null, boolean]> = [
  // [name, the board's snapshot, flag on]
  ['live', snapshot('live', 'live'), true],
  ['break', snapshot('break', 'paused'), true],
  ['idle', null, true],
  ['flag off', snapshot('live', 'live'), false],
];

const VIEWERS: Array<[string, string | null, string | null, boolean]> = [
  // [name, role on the comp, the comp this phone is marked to light, held while live]
  ['climber', null, null, true],
  ['staff', 'judge', null, false],
  // Marked to light this comp, though the role read says the account is not staff.
  ['lighting device', null, COMP, false],
  ['lighting device for another comp', null, 'comp-other', true],
];

function arrange(snap: CompWallSnapshot | null, flagEnabled: boolean, role: string | null, lighting: string | null) {
  ctrl.flagEnabled = flagEnabled;
  ctrl.snapshot = snap;
  ctrl.viewerRole = role;
  ctrl.lightingCompUuid = lighting;
}

beforeEach(() => {
  resetCompBoardHoldStore();
  resetDriveModeForTests();
  sheet.mockClear();
  ctrl.bluetooth = makeBluetooth();
  ctrl.activeBoard = { uuid: BOARD };
  ctrl.climbBoardConnect = null;
  ctrl.scrubberProps = null;
  ctrl.emptyStateConnect = null;
});

afterEach(() => {
  cleanup();
});

describe('every path that lights a board × viewer × phase', () => {
  for (const [entryPoint, run] of ENTRY_POINTS) {
    for (const [viewerName, role, lighting, heldWhileLive] of VIEWERS) {
      for (const [phaseName, snap, flagEnabled] of PHASES) {
        const held = heldWhileLive && phaseName === 'live';
        it(`${entryPoint}: ${viewerName}, ${phaseName} → ${held ? 'Comp sheet' : 'lights'}`, async () => {
          arrange(snap, flagEnabled, role, lighting);
          render(createElement(CompBoardHoldRuntime));
          const lit = await run();
          expect(outcomeOf(lit)).toBe(held ? 'comp_sheet' : 'lit');
        });
      }
    }
  }
});

describe('auto-send: a link held when the category goes live', () => {
  for (const [viewerName, role, lighting, heldWhileLive] of VIEWERS) {
    for (const [phaseName, snap, flagEnabled] of PHASES) {
      const held = heldWhileLive && phaseName === 'live';
      it(`${viewerName}, ${phaseName} → ${held ? 'lets go, Comp sheet' : 'keeps writing'}`, () => {
        arrange(snap, flagEnabled, role, lighting);
        ctrl.bluetooth = makeBluetooth({ isConnected: true });
        render(createElement(CompBoardHoldRuntime));
        // Keeping the link is what lets the auto-sender write the next climb.
        const keptLink = (ctrl.bluetooth as Fake).disconnect.mock.calls.length === 0;
        expect(outcomeOf(keptLink)).toBe(held ? 'comp_sheet' : 'lit');
      });
    }
  }

  it('releases a wall with no lights the same way', () => {
    arrange(PHASES[0][1], true, null, null);
    ctrl.bluetooth = makeBluetooth({ virtualWallHeld: true });
    render(createElement(CompBoardHoldRuntime));
    expect((ctrl.bluetooth as Fake).releaseVirtualWall).toHaveBeenCalledTimes(1);
    expect(sheet).toHaveBeenCalledTimes(1);
  });
});
