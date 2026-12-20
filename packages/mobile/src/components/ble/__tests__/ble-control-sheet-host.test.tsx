// @vitest-environment jsdom
import { createElement, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { QuantumBleControlSheet } from '../QuantumBleControlSheet';
import type { QuantumBluetoothActions, QuantumBluetoothState } from '../../../providers/quantum-bluetooth-provider';
import type { QuantumClimbLightTarget } from '../../../lib/ble/quantum-climb-lights';
import type { Climb } from '@boardsesh/shared-schema';

const mockSetMoonboardLightAdjacentHolds = vi.fn();
const mockReassertWall = vi.fn();
const mockBluetooth = {
  isConnected: true,
  canDriveWall: false,
  boardName: 'moonboard',
  layoutId: 7001,
  moonboardLightAdjacentHolds: false,
  setMoonboardLightAdjacentHolds: mockSetMoonboardLightAdjacentHolds,
  reassertWall: mockReassertWall,
  armUndoWallChangeToast: vi.fn(),
  clearBoard: vi.fn(),
  turnOffAllLights: vi.fn((): Promise<boolean> | undefined => undefined),
  releaseVirtualWall: vi.fn(),
};
const mockBluetoothContext = vi.hoisted(() => ({
  current: null as typeof mockBluetooth | null,
}));
const mockBleControlSheet = vi.hoisted(() => ({
  props: null as {
    showLightAdjacentHolds: boolean;
    spraywallAdjacentLighting?: boolean;
    lightAdjacentHoldsEnabled: boolean;
    onToggleLightAdjacentHolds: (enabled: boolean) => void;
    onClearLights: () => void;
    onReassert: () => void;
    showLightingSwitches?: boolean;
    showDisconnectWhenDrivingEnds?: boolean;
    onDisconnect?: () => void;
    linked?: boolean;
    onDrive?: () => void;
    status?: unknown;
    keepLighting?: {
      label: string;
      choice: string;
      options: readonly { key: string; label: string }[];
      onChange: (choice: string) => void;
    };
    onToggleDisconnectWhenDrivingEnds: (enabled: boolean) => void;
    onToggleAlwaysDrive: (enabled: boolean) => void;
    alwaysDrive: boolean;
  } | null,
}));
const settingsAnalytics = vi.hoisted(() => ({ trackSettingChanged: vi.fn() }));
// Quantum stays off (null contexts, no board) unless a test turns it on.
const mockQuantum = vi.hoisted(() => ({
  state: null as QuantumBluetoothState | null,
  actions: null as QuantumBluetoothActions | null,
  activeBoard: undefined as { boardType: string; layoutId: number; sizeId: number } | undefined,
  queueClimb: null as { uuid: string } | null,
  target: null as QuantumClimbLightTarget | null,
  /** Every climb the sheet asked to build a Quantum light target for. */
  targetClimbUuids: [] as string[],
  sheetProps: null as ComponentProps<typeof QuantumBleControlSheet> | null,
  /** Sees every render of the sheet, for tests about what a first render shows. */
  onSheetRender: null as ((props: ComponentProps<typeof QuantumBleControlSheet>) => void) | null,
}));
vi.mock('../QuantumBleControlSheet', () => ({
  QuantumBleControlSheet: (props: ComponentProps<typeof QuantumBleControlSheet>) => {
    mockQuantum.sheetProps = props;
    mockQuantum.onSheetRender?.(props);
    return null;
  },
}));
vi.mock('../../../providers/quantum-bluetooth-context', () => ({
  useOptionalQuantumBluetoothState: () => mockQuantum.state,
  useOptionalQuantumBluetoothActions: () => mockQuantum.actions,
}));
vi.mock('../../../lib/ble/quantum-climb-lights', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/ble/quantum-climb-lights')>()),
  buildQuantumClimbLightTarget: (climb: { uuid: string; controllerRouteUuid?: string }) => {
    mockQuantum.targetClimbUuids.push(climb.uuid);
    if (!mockQuantum.target) {
      return { ok: false, reason: 'missing-geometry' };
    }
    // A climb carrying its own route (the creator's target) is lit as itself.
    const target = climb.controllerRouteUuid
      ? { ...mockQuantum.target, climbUuid: climb.uuid, controllerRouteUuid: climb.controllerRouteUuid }
      : mockQuantum.target;
    return { ok: true, target };
  },
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: mockQuantum.activeBoard }) }));
vi.mock('../../../lib/settings-analytics', () => settingsAnalytics);
const spraywallLighting = vi.hoisted(() => ({ eligible: false }));
vi.mock('../../../lib/spray/use-spray-wall-adjacent-lighting', () => ({
  useSprayWallAdjacentLightingEligible: () => spraywallLighting.eligible,
}));

vi.mock('../../../providers/bluetooth-provider', () => ({
  useOptionalBluetoothContext: () => mockBluetoothContext.current,
}));

vi.mock('../../../lib/ble/bluetooth-status-store', () => ({
  disconnectAllBluetooth: vi.fn(),
}));

const mockSettings = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  setters: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock('../../../settings', () => ({
  useSetting: (key: string) => {
    mockSettings.setters[key] ??= vi.fn();
    return [key in mockSettings.values ? mockSettings.values[key] : false, mockSettings.setters[key]];
  },
  getSetting: (key: string) => (key in mockSettings.values ? mockSettings.values[key] : false),
}));
const haptics = vi.hoisted(() => ({ hapticSelection: vi.fn(), hapticSuccess: vi.fn(), hapticError: vi.fn() }));
vi.mock('../../../lib/haptics', () => haptics);
const announceQueued = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/announce-queued', () => ({ announceQueued }));
vi.mock('../../../lib/analytics-wall-control', () => ({
  trackDriveModeEnded: vi.fn(),
  trackDriveModeStarted: vi.fn(),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useIsSharedSession: () => false,
  useQueueData: () => ({
    currentClimbQueueItem: mockQuantum.queueClimb
      ? { uuid: mockQuantum.queueClimb.uuid, climb: mockQuantum.queueClimb }
      : null,
  }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock('../BleControlSheet', () => ({
  BleControlSheet: (props: NonNullable<typeof mockBleControlSheet.props>) => {
    mockBleControlSheet.props = props;
    return createElement(
      'button',
      { type: 'button', onClick: () => props.onToggleLightAdjacentHolds(true) },
      'toggle adjacent holds',
    );
  },
}));

import { BleControlSheetHost } from '../BleControlSheetHost';
import { QueueActiveClimbContext } from '../../../providers/queue/queue-contexts';
import { resetWallCleared, useWallClearedClimbUuid } from '../wall-cleared-store';
import { renderHook } from '@testing-library/react';
import {
  enterDriveMode,
  getDriveMode,
  getLastDriveModeExitReason,
  markDriveLive,
  resetDriveModeForTests,
  subscribeDriveEnded,
  type DriveEnded,
} from '../../play-drawer/drive-mode-store';
import { isDrivingWall } from '../../play-drawer/use-climb-change-lights';

describe('BleControlSheetHost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBluetooth.boardName = 'moonboard';
    mockBluetooth.moonboardLightAdjacentHolds = false;
    mockBluetoothContext.current = mockBluetooth;
    mockBleControlSheet.props = null;
    mockSettings.values = {};
    mockSettings.setters = {};
    spraywallLighting.eligible = false;
  });

  // 2.7, spec B4: the timer at the wall in two taps, on both sheets.
  it.each([
    ['the app-wide sheet', undefined],
    ['the player’s sheet', false],
  ] as const)('%s leads with Stop driving after', (_host, showLightingSwitches) => {
    mockBluetooth.boardName = 'kilter';
    mockSettings.values = { putOnBoardKeepsLighting: '30' };
    render(<BleControlSheetHost visible onClose={vi.fn()} showLightingSwitches={showLightingSwitches} />);
    const row = mockBleControlSheet.props?.keepLighting;
    expect(row).toMatchObject({ label: 'settings:ble.lighting.keep.label', choice: '30' });
    expect(row?.options.map((option) => option.key)).toEqual(['off', '30', '45', '60', '120', '300', 'until_stopped']);
    expect(row?.options.map((option) => option.label)).toEqual([
      'settings:ble.lighting.keep.off',
      'settings:ble.lighting.keep.options.30',
      'settings:ble.lighting.keep.options.45',
      'settings:ble.lighting.keep.options.60',
      'settings:ble.lighting.keep.options.120',
      'settings:ble.lighting.keep.options.300',
      'settings:ble.lighting.keep.untilStopped',
    ]);
    row?.onChange('off');
    expect(settingsAnalytics.trackSettingChanged).toHaveBeenCalledExactlyOnceWith(
      'boardControls',
      'putOnBoardKeepsLighting',
      'off',
    );
    expect(mockSettings.setters.putOnBoardKeepsLighting).toHaveBeenCalledWith('off');
  });

  // One Stop driving after for every board (2026-11): a connected MoonBoard's
  // sheet shows and writes the same choice, whatever the retired MoonBoard one says.
  it('takes the one Stop driving after choice on a connected MoonBoard', () => {
    mockSettings.values = { putOnBoardKeepsLighting: '30', moonboardPutOnBoardKeepsLighting: '60' };
    render(<BleControlSheetHost visible onClose={vi.fn()} />);
    const row = mockBleControlSheet.props?.keepLighting;
    expect(row).toMatchObject({ label: 'settings:ble.lighting.keep.label', choice: '30' });
    row?.onChange('until_stopped');
    expect(settingsAnalytics.trackSettingChanged).toHaveBeenCalledExactlyOnceWith(
      'boardControls',
      'putOnBoardKeepsLighting',
      'until_stopped',
    );
    expect(mockSettings.setters.putOnBoardKeepsLighting).toHaveBeenCalledWith('until_stopped');
    expect(mockSettings.setters.moonboardPutOnBoardKeepsLighting).toBeUndefined();
  });

  // Always drive the wall drives with no end: no timer applies, so no row.
  it('leaves Stop driving after out while Always drive the wall is on', () => {
    mockBluetooth.boardName = 'kilter';
    mockSettings.values = { alwaysDrive: true, putOnBoardKeepsLighting: '30' };
    render(<BleControlSheetHost visible onClose={vi.fn()} />);
    expect(mockBleControlSheet.props?.keepLighting).toBeUndefined();
    expect(mockBleControlSheet.props?.alwaysDrive).toBe(true);
  });

  it('reads an unknown stored choice as the default: 45 s, on a MoonBoard too', () => {
    render(<BleControlSheetHost visible onClose={vi.fn()} />);
    expect(mockBleControlSheet.props?.keepLighting?.choice).toBe('45');
    cleanup();
    mockBluetooth.boardName = 'kilter';
    render(<BleControlSheetHost visible onClose={vi.fn()} />);
    expect(mockBleControlSheet.props?.keepLighting?.choice).toBe('45');
  });

  it('passes the player’s status line through', () => {
    const status = createElement('span', null, 'On the wall');
    render(<BleControlSheetHost visible onClose={vi.fn()} status={status} />);
    expect(mockBleControlSheet.props?.status).toBe(status);
  });

  // #7000: only the player's sheet drops Disconnect Bluetooth when driving
  // ends and Always drive the wall; the app-wide sheet keeps them whatever the QA switch says.
  it.each([
    ['the app-wide sheet', undefined, true],
    ['the player’s sheet', false, false],
  ] as const)('%s shows the lighting switches: %s', (_host, showLightingSwitches, shown) => {
    render(<BleControlSheetHost visible onClose={vi.fn()} showLightingSwitches={showLightingSwitches} />);

    expect(mockBleControlSheet.props?.showLightingSwitches).toBe(shown);
    // The MoonBoard-only switch lives nowhere else, so it stays.
    expect(mockBleControlSheet.props?.showLightAdjacentHolds).toBe(true);
  });

  it('re-lights the current climb after changing the MoonBoard adjacent-hold setting', () => {
    const { getByText } = render(<BleControlSheetHost visible onClose={vi.fn()} />);

    fireEvent.click(getByText('toggle adjacent holds'));

    expect(mockSetMoonboardLightAdjacentHolds).toHaveBeenCalledWith(true);
    expect(mockReassertWall).toHaveBeenCalledTimes(1);
    // A toggle, not a press: it never carries to the next connect's link, so a
    // bulb connect right after it keeps the #4979 hold.
    expect(mockReassertWall).toHaveBeenCalledWith();
    expect(mockSetMoonboardLightAdjacentHolds.mock.invocationCallOrder[0]).toBeLessThan(
      mockReassertWall.mock.invocationCallOrder[0],
    );
  });

  // 2.7: the lightbulb's sheet is the quickest place to turn Light
  // automatically on, so its switches report like the Board page's rows.
  it.each([
    ['onToggleAlwaysDrive', 'alwaysDrive'],
    ['onToggleDisconnectWhenDrivingEnds', 'disconnectWhenDrivingEnds'],
  ] as const)('%s reports Setting Changed and saves the setting', (handler, key) => {
    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    mockBleControlSheet.props?.[handler](true);

    expect(settingsAnalytics.trackSettingChanged).toHaveBeenCalledExactlyOnceWith('boardControls', key, true);
    expect(mockSettings.setters[key]).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('reports the MoonBoard adjacent-hold switch too', () => {
    const { getByText } = render(<BleControlSheetHost visible onClose={vi.fn()} />);

    fireEvent.click(getByText('toggle adjacent holds'));

    expect(settingsAnalytics.trackSettingChanged).toHaveBeenCalledExactlyOnceWith(
      'boardControls',
      'moonboardLightAdjacentHolds',
      true,
    );
  });

  it('shows the adjacent-hold control for MoonBoard', () => {
    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    expect(mockBleControlSheet.props?.showLightAdjacentHolds).toBe(true);
  });

  it('hides the adjacent-hold control for a non-MoonBoard board', () => {
    mockBluetooth.boardName = 'kilter';

    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    expect(mockBleControlSheet.props?.showLightAdjacentHolds).toBe(false);
  });

  it.each([true, false])('shows the Spraywall control only when its layout is eligible: %s', (eligible) => {
    mockBluetooth.boardName = 'spray';
    spraywallLighting.eligible = eligible;
    mockSettings.values = { spraywallLightAdjacentHolds: true };
    render(<BleControlSheetHost visible onClose={vi.fn()} showLightingSwitches={false} />);
    expect(mockBleControlSheet.props?.showLightAdjacentHolds).toBe(eligible);
    expect(mockBleControlSheet.props?.spraywallAdjacentLighting).toBe(eligible);
    if (eligible) {
      expect(mockBleControlSheet.props?.lightAdjacentHoldsEnabled).toBe(true);
    }
  });

  it('saves Spraywall upper lighting independently and leaves relighting to the committed setting', () => {
    mockBluetooth.boardName = 'spray';
    spraywallLighting.eligible = true;
    mockBluetooth.moonboardLightAdjacentHolds = true;
    const { getByText } = render(<BleControlSheetHost visible onClose={vi.fn()} />);
    expect(mockBleControlSheet.props?.lightAdjacentHoldsEnabled).toBe(false);
    fireEvent.click(getByText('toggle adjacent holds'));
    expect(settingsAnalytics.trackSettingChanged).toHaveBeenCalledExactlyOnceWith(
      'boardControls',
      'spraywallLightAdjacentHolds',
      true,
    );
    expect(mockSettings.setters.spraywallLightAdjacentHolds).toHaveBeenCalledExactlyOnceWith(true);
    expect(mockSetMoonboardLightAdjacentHolds).not.toHaveBeenCalled();
    expect(mockReassertWall).not.toHaveBeenCalled();
  });

  // #6939: the player's wall status line learns the wall went dark from here.
  it('remembers which climb Turn off all lights darkened, and Re-light forgets it', () => {
    resetWallCleared();
    render(
      createElement(
        QueueActiveClimbContext.Provider,
        { value: { activeClimbUuid: 'climb-on-the-wall' } },
        createElement(BleControlSheetHost, { visible: true, onClose: vi.fn() }),
      ),
    );
    const cleared = renderHook(() => useWallClearedClimbUuid());

    mockBleControlSheet.props?.onClearLights();
    cleared.rerender();
    // #7015: through the path that also tells every other viewer.
    expect(mockBluetooth.turnOffAllLights).toHaveBeenCalledTimes(1);
    expect(mockBluetooth.clearBoard).not.toHaveBeenCalled();
    expect(cleared.result.current).toBe('climb-on-the-wall');

    mockBleControlSheet.props?.onReassert();
    cleared.rerender();
    expect(cleared.result.current).toBeNull();
    expect(mockReassertWall).toHaveBeenCalledTimes(1);
  });

  // Re-light's reassertWall re-pushes the queue's current climb. The creator's
  // live preview is not that climb, so it passes its own write.
  it("re-lights through the caller's write instead of the queue's climb when one is passed", () => {
    const onRelight = vi.fn(() => true);
    render(<BleControlSheetHost visible onClose={vi.fn()} targetOnly onRelight={onRelight} />);

    mockBleControlSheet.props?.onReassert();

    expect(onRelight).toHaveBeenCalledOnce();
    expect(mockReassertWall).not.toHaveBeenCalled();
    expect(mockBluetooth.armUndoWallChangeToast).not.toHaveBeenCalled();
  });

  it("keeps a dark wall dark in the store when the caller's Re-light writes nothing", () => {
    resetWallCleared();
    let wrote = false;
    render(
      createElement(
        QueueActiveClimbContext.Provider,
        { value: { activeClimbUuid: 'climb-on-the-wall' } },
        createElement(BleControlSheetHost, {
          visible: true,
          onClose: vi.fn(),
          targetOnly: true,
          onRelight: () => wrote,
        }),
      ),
    );
    const cleared = renderHook(() => useWallClearedClimbUuid());
    mockBleControlSheet.props?.onClearLights();
    cleared.rerender();
    expect(cleared.result.current).toBe('climb-on-the-wall');

    // A wall of another size: nothing written, so the wall is still dark.
    mockBleControlSheet.props?.onReassert();
    cleared.rerender();
    expect(cleared.result.current).toBe('climb-on-the-wall');

    wrote = true;
    mockBleControlSheet.props?.onReassert();
    cleared.rerender();
    expect(cleared.result.current).toBeNull();
  });

  // 2.7: a dark wall is the climber stopping. A drive left running behind a
  // button that reads Put on board would light the next pick.
  it.each([
    ['a timed drive', 45_000],
    ['an open-ended drive', null],
  ] as const)('Turn off all lights ends %s and says so', (_drive, windowMs) => {
    resetDriveModeForTests();
    mockBluetooth.boardName = 'kilter';
    enterDriveMode({ startedBy: 'tap', sessionId: null, boardId: null, windowMs, windowSetting: null });
    markDriveLive();
    expect(isDrivingWall()).toBe(true);
    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    mockBleControlSheet.props?.onClearLights();

    expect(getDriveMode()).toBeNull();
    expect(getLastDriveModeExitReason()).toBe('stopped');
    expect(isDrivingWall()).toBe(false);
    expect(announceQueued).toHaveBeenCalledExactlyOnceWith('session:playView.wallControl.stoppedDriving');
    expect(mockBluetooth.turnOffAllLights).toHaveBeenCalledTimes(1);
  });

  // Disconnect Bluetooth when driving ends lets go on this `stopped` end, but
  // only once the lights-off write has gone: never mid-write.
  it('hands on a stopped end that waits for the lights-off write', async () => {
    resetDriveModeForTests();
    mockBluetooth.boardName = 'kilter';
    let finishWrite: (ok: boolean) => void = () => {};
    mockBluetooth.turnOffAllLights.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishWrite = resolve;
        }),
    );
    const ends: DriveEnded[] = [];
    const unsubscribe = subscribeDriveEnded((ended) => ends.push(ended));
    enterDriveMode({ startedBy: 'swipe', sessionId: null, boardId: null });
    markDriveLive();
    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    mockBleControlSheet.props?.onClearLights();

    expect(ends).toHaveLength(1);
    expect(ends[0]?.reason).toBe('stopped');
    let waited = false;
    void ends[0]?.disconnectAfter?.().then(() => {
      waited = true;
    });
    await Promise.resolve();
    expect(waited).toBe(false);
    finishWrite(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(waited).toBe(true);
    unsubscribe();
  });

  it('Turn off all lights with nothing driving leaves the lighting settings alone', () => {
    resetDriveModeForTests();
    mockSettings.values = { alwaysDrive: true };
    render(<BleControlSheetHost visible onClose={vi.fn()} />);

    mockBleControlSheet.props?.onClearLights();

    expect(announceQueued).not.toHaveBeenCalled();
    expect(mockSettings.setters.alwaysDrive).not.toHaveBeenCalled();
    expect(mockBluetooth.turnOffAllLights).toHaveBeenCalledTimes(1);
  });

  // #7000: the player passes the climb it shows, so Turn off all lights from a
  // lit preview marks that climb dark rather than the queue's head.
  it('marks the climb the player names, not the queue head', () => {
    resetWallCleared();
    render(
      createElement(
        QueueActiveClimbContext.Provider,
        { value: { activeClimbUuid: 'queue-head' } },
        createElement(BleControlSheetHost, { visible: true, onClose: vi.fn(), clearedClimbUuid: 'lit-preview' }),
      ),
    );
    const cleared = renderHook(() => useWallClearedClimbUuid());

    mockBleControlSheet.props?.onClearLights();
    cleared.rerender();
    expect(cleared.result.current).toBe('lit-preview');
  });

  it('renders no sheet without a Bluetooth context', () => {
    mockBluetoothContext.current = null;
    const onClose = vi.fn();

    const { container } = render(<BleControlSheetHost visible onClose={onClose} />);

    expect(container.firstChild).toBeNull();
    expect(mockBleControlSheet.props).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps LAN controls open, hides the Bluetooth timer and releases its virtual hold', () => {
    mockBluetoothContext.current = { ...mockBluetooth, boardName: 'spray', isConnected: false, canDriveWall: true };
    const onClose = vi.fn();
    render(<BleControlSheetHost visible onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockBleControlSheet.props?.linked).toBe(true);
    expect(mockBleControlSheet.props?.showDisconnectWhenDrivingEnds).toBe(false);
    mockBleControlSheet.props?.onDisconnect?.();
    expect(mockBluetooth.releaseVirtualWall).toHaveBeenCalledOnce();
  });

  it('marks a LAN wall dark only after a successful physical clear', async () => {
    resetWallCleared();
    mockBluetoothContext.current = { ...mockBluetooth, boardName: 'spray', isConnected: false, canDriveWall: true };
    mockBluetooth.turnOffAllLights.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<BleControlSheetHost visible onClose={vi.fn()} clearedClimbUuid="lan-route" />);
    const cleared = renderHook(() => useWallClearedClimbUuid());
    await act(async () => mockBleControlSheet.props?.onClearLights());
    expect(cleared.result.current).toBeNull();
    await act(async () => mockBleControlSheet.props?.onClearLights());
    expect(cleared.result.current).toBe('lan-route');
  });

  // #7113: a sheet offering Light every climb opens with no link, showing that row.
  it('stays open with no link while it offers Light every climb, and closes without it', () => {
    mockBluetoothContext.current = { ...mockBluetooth, isConnected: false };
    const onDrive = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(<BleControlSheetHost visible onClose={onClose} onDrive={onDrive} />);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockBleControlSheet.props).toMatchObject({ linked: false, onDrive });
    rerender(<BleControlSheetHost visible onClose={onClose} />);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('BleControlSheetHost on a Quantum wall', () => {
  const startDriving = vi.fn<QuantumBluetoothActions['startDriving']>();
  const refresh = vi.fn<QuantumBluetoothActions['refresh']>();
  const removeLayer = vi.fn<QuantumBluetoothActions['removeLayer']>();

  beforeEach(() => {
    vi.clearAllMocks();
    refresh.mockReset().mockResolvedValue(null);
    removeLayer.mockReset();
    startDriving.mockReset();
    mockBluetoothContext.current = mockBluetooth;
    mockQuantum.sheetProps = null;
    mockQuantum.activeBoard = { boardType: 'quantum', layoutId: 9101, sizeId: 9201 };
    mockQuantum.queueClimb = { uuid: 'queue-climb' };
    mockQuantum.target = {
      controllerRouteUuid: '10000000-0000-4000-8000-000000000001',
      diodeIds: [1],
      placementIds: [1_000_001],
      layoutId: 9101,
      sizeId: 9201,
      geometryGeneration: 1,
      climbUuid: 'queue-climb',
      angle: 40,
      geometryKnown: true,
    };
    mockQuantum.state = {
      status: 'connected',
      isAvailable: true,
      connection: null,
      metadata: null,
      roster: { revision: 1, observedAtMs: 0, players: [] },
      player: { controllerUserUuid: '20000000-0000-4000-8000-000000000001' },
      driverStatus: 'available',
      lastError: null,
    };
    mockQuantum.actions = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      refresh,
      activateLayer: vi.fn(),
      removeLayer,
      startDriving,
      stopDriving: vi.fn(),
    };
  });

  afterEach(() => {
    mockQuantum.state = null;
    mockQuantum.actions = null;
    mockQuantum.activeBoard = undefined;
    mockQuantum.queueClimb = null;
    mockQuantum.target = null;
    mockQuantum.targetClimbUuids = [];
    mockQuantum.onSheetRender = null;
  });

  // The creator's sheet (`targetOnly`): the queue holds another route here.
  it("never lights the queue's route for the creator: no target, no layer rows", async () => {
    render(<BleControlSheetHost visible onClose={vi.fn()} controlClimbTarget={null} targetOnly />);
    await act(async () => {});

    expect(mockQuantum.sheetProps?.rows).toEqual([]);
    expect(mockQuantum.sheetProps?.onDisconnect).toEqual(expect.any(Function));
    expect(mockQuantum.targetClimbUuids).not.toContain('queue-climb');
  });

  it("aims the creator's sheet at the editor's route once it is passed in", async () => {
    const editorRoute = { uuid: 'editor-climb' } as unknown as Climb;
    render(<BleControlSheetHost visible onClose={vi.fn()} controlClimbTarget={editorRoute} targetOnly />);
    await act(async () => {});

    expect(mockQuantum.sheetProps?.rows.length).toBeGreaterThan(0);
    expect(mockQuantum.targetClimbUuids).toContain('editor-climb');
    expect(mockQuantum.targetClimbUuids).not.toContain('queue-climb');
  });

  it("lights the editor's route, not the queue's, from a layer row on the creator's sheet", async () => {
    startDriving.mockResolvedValue(undefined);
    const editorRoute = {
      uuid: 'editor-climb',
      controllerRouteUuid: '40000000-0000-4000-8000-000000000001',
    } as unknown as Climb;
    render(<BleControlSheetHost visible onClose={vi.fn()} controlClimbTarget={editorRoute} targetOnly />);
    await act(async () => {});
    const row = mockQuantum.sheetProps?.rows[0];
    expect(row?.canPick).toBe(true);

    await act(async () => {
      mockQuantum.sheetProps?.onLayerPress(row!);
    });

    expect(startDriving).toHaveBeenCalledOnce();
    expect(startDriving.mock.calls[0][0]).toMatchObject({
      climbUuid: 'editor-climb',
      controllerRouteUuid: '40000000-0000-4000-8000-000000000001',
    });
  });

  const GENERIC = 'lightControl.quantum.actionFailed';
  const OWN_ROUTE = '30000000-0000-4000-8000-000000000001';

  function deferred() {
    let resolve: () => void = () => {};
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<void>((resolvePromise, rejectPromise) => {
      resolve = () => resolvePromise();
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  async function openSheet(onClose: () => void) {
    const view = render(<BleControlSheetHost visible onClose={onClose} />);
    // Opening the sheet refreshes the roster; a color pick waits for that to settle.
    await act(async () => {});
    return view;
  }

  async function pickFirstColor(onClose: () => void) {
    const view = await openSheet(onClose);
    const row = mockQuantum.sheetProps?.rows[0];
    expect(row?.action.kind).toBe('light');
    await act(async () => {
      mockQuantum.sheetProps?.onLayerPress(row!);
    });
    return view;
  }

  /** The queue moves while the pick waits: to `climb`, lit by `target` or not at all. */
  async function moveQueue(
    view: Awaited<ReturnType<typeof openSheet>>,
    onClose: () => void,
    climb: { uuid: string } | null,
    target: QuantumClimbLightTarget | null,
  ) {
    mockQuantum.queueClimb = climb;
    mockQuantum.target = target;
    await act(async () => {
      view.rerender(<BleControlSheetHost visible onClose={onClose} />);
    });
  }

  it('closes once the chosen color lights the climb, with a success haptic', async () => {
    startDriving.mockResolvedValue(undefined);
    const onClose = vi.fn();
    await pickFirstColor(onClose);
    expect(startDriving).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ slot: 0, controllerRouteUuid: '10000000-0000-4000-8000-000000000001' }),
    );
    expect(onClose).toHaveBeenCalledOnce();
    expect(haptics.hapticSuccess).toHaveBeenCalledOnce();
    expect(haptics.hapticSuccess.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
    expect(haptics.hapticError).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
  });

  // A pick that fails while its climb can still be lit (a write error) keeps
  // the sheet open with the generic line instead of closing as if it worked.
  it('stays open with the generic line and an error haptic when a pick fails', async () => {
    startDriving.mockRejectedValue(new Error('write failed'));
    const onClose = vi.fn();
    await pickFirstColor(onClose);
    expect(startDriving).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);
    expect(mockQuantum.sheetProps?.busyAction).toBeNull();
    expect(haptics.hapticError).toHaveBeenCalledOnce();
    expect(haptics.hapticSuccess).not.toHaveBeenCalled();
  });

  // #8558's own case: the queue moves while the pick waits, then the pick
  // rejects. The line says why, and the earlier queue move does not clear it.
  it.each([
    ['to no climb', null, 'lightControl.quantum.noClimb'],
    ['to a climb that cannot be lit', { uuid: 'unlightable-climb' }, 'lightControl.quantum.geometryMissing'],
  ] as const)('says why a pick lit nothing after the queue moved %s', async (_move, climb, reason) => {
    const pick = deferred();
    startDriving.mockReturnValue(pick.promise);
    const onClose = vi.fn();
    const view = await pickFirstColor(onClose);
    await moveQueue(view, onClose, climb, null);
    await act(async () => pick.reject(new Error('Quantum queue moved')));
    expect(onClose).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBe(reason);
    expect(haptics.hapticError).toHaveBeenCalledOnce();
  });

  it('drops a pick failure once the climb to light changes, and does not bring it back', async () => {
    const pick = deferred();
    startDriving.mockReturnValue(pick.promise);
    const onClose = vi.fn();
    const view = await pickFirstColor(onClose);
    const lightableTarget = mockQuantum.target;
    await moveQueue(view, onClose, null, null);
    await act(async () => pick.reject(new Error('Quantum queue moved')));
    expect(mockQuantum.sheetProps?.actionError).toBe('lightControl.quantum.noClimb');

    await moveQueue(view, onClose, { uuid: 'queue-climb' }, lightableTarget);
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
    await moveQueue(view, onClose, null, null);
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
  });

  it('keeps a failed removal’s line when the climb changes, with an error haptic', async () => {
    mockQuantum.state = {
      ...mockQuantum.state!,
      roster: {
        revision: 1,
        observedAtMs: 0,
        players: [
          { userId: '20000000-0000-4000-8000-000000000001', routeId: OWN_ROUTE, color: 0x00ffff, remainingSeconds: 60 },
        ],
      },
    };
    removeLayer.mockRejectedValue(new Error('remove failed'));
    const onClose = vi.fn();
    const view = await openSheet(onClose);
    const removal = mockQuantum.sheetProps?.removals[0];
    expect(removal?.controllerRouteUuid).toBe(OWN_ROUTE);
    await act(async () => {
      mockQuantum.sheetProps?.onRemove(removal!);
    });
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);
    expect(haptics.hapticError).toHaveBeenCalledOnce();
    await moveQueue(view, onClose, null, null);
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);
  });

  // A sheet presenting does not buzz, so neither does the refresh it starts.
  it('shows a failed refresh on open without a haptic', async () => {
    refresh.mockRejectedValue(new Error('refresh failed'));
    await openSheet(vi.fn());
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);
    expect(haptics.hapticError).not.toHaveBeenCalled();
    expect(haptics.hapticSuccess).not.toHaveBeenCalled();
  });

  it('clears the line when the next pick starts and when the sheet closes', async () => {
    const pick = deferred();
    startDriving.mockRejectedValueOnce(new Error('write failed')).mockReturnValueOnce(pick.promise);
    const onClose = vi.fn();
    const view = await pickFirstColor(onClose);
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);
    const row = mockQuantum.sheetProps?.rows[0];
    await act(async () => {
      mockQuantum.sheetProps?.onLayerPress(row!);
    });
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
    expect(mockQuantum.sheetProps?.busyAction).toBe(0);
    await act(async () => pick.reject(new Error('write failed')));
    expect(mockQuantum.sheetProps?.actionError).toBe(GENERIC);

    await act(async () => {
      view.rerender(<BleControlSheetHost visible={false} onClose={onClose} />);
    });
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
  });

  // A pick that fails after the climber swiped the sheet away never buzzes or
  // stores its line: no render of the reopened sheet, the first included, has it
  // (the first render is what a screen reader would announce).
  it('ignores a pick that fails after the sheet closed', async () => {
    const pick = deferred();
    startDriving.mockReturnValue(pick.promise);
    const onClose = vi.fn();
    const view = await pickFirstColor(onClose);
    await act(async () => {
      view.rerender(<BleControlSheetHost visible={false} onClose={onClose} />);
    });
    await act(async () => pick.reject(new Error('write failed')));
    expect(haptics.hapticError).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
    const errorsShown: (string | null)[] = [];
    mockQuantum.onSheetRender = (sheetProps) => errorsShown.push(sheetProps.actionError);
    await act(async () => {
      view.rerender(<BleControlSheetHost visible onClose={onClose} />);
    });
    expect(errorsShown.length).toBeGreaterThan(0);
    expect(errorsShown.every((error) => error === null)).toBe(true);
  });

  // A pick started in one opening must not act on the next: no haptic, no
  // close, no error line, and it leaves the next opening's own pick running.
  it.each([
    ['lights', 'resolve'],
    ['fails', 'reject'],
  ] as const)('keeps a later opening untouched when an earlier pick %s', async (_case, outcome) => {
    const firstPick = deferred();
    const secondPick = deferred();
    startDriving.mockReturnValueOnce(firstPick.promise).mockReturnValueOnce(secondPick.promise);
    const onClose = vi.fn();
    const view = await pickFirstColor(onClose);
    await act(async () => {
      view.rerender(<BleControlSheetHost visible={false} onClose={onClose} />);
    });
    await act(async () => {
      view.rerender(<BleControlSheetHost visible onClose={onClose} />);
    });
    // Reopening refreshes the roster; a pick waits for that to settle.
    await act(async () => {});
    const secondRow = mockQuantum.sheetProps?.rows[1];
    expect(secondRow?.action.kind).toBe('light');
    await act(async () => {
      mockQuantum.sheetProps?.onLayerPress(secondRow!);
    });
    expect(mockQuantum.sheetProps?.busyAction).toBe(1);

    await act(async () => {
      if (outcome === 'resolve') {
        firstPick.resolve();
      } else {
        firstPick.reject(new Error('write failed'));
      }
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(haptics.hapticSuccess).not.toHaveBeenCalled();
    expect(haptics.hapticError).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
    expect(mockQuantum.sheetProps?.busyAction).toBe(1);

    await act(async () => secondPick.resolve());
    expect(haptics.hapticSuccess).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('ignores a removal that fails after the sheet closed', async () => {
    let rejectRemoval: (error: Error) => void = () => {};
    removeLayer.mockReturnValue(
      new Promise<never>((_resolve, reject) => {
        rejectRemoval = reject;
      }),
    );
    mockQuantum.state = {
      ...mockQuantum.state!,
      roster: {
        revision: 1,
        observedAtMs: 0,
        players: [
          {
            userId: '20000000-0000-4000-8000-000000000001',
            routeId: OWN_ROUTE,
            color: 0x00ff00,
            remainingSeconds: 60,
          },
        ],
      },
    };
    const onClose = vi.fn();
    const view = await openSheet(onClose);
    const ownRemoval = mockQuantum.sheetProps?.removals[0];
    expect(ownRemoval?.controllerRouteUuid).toBe(OWN_ROUTE);
    await act(async () => {
      mockQuantum.sheetProps?.onRemove(ownRemoval!);
    });
    expect(mockQuantum.sheetProps?.busyAction).toBe(ownRemoval?.controllerUserUuid);
    await act(async () => {
      view.rerender(<BleControlSheetHost visible={false} onClose={onClose} />);
    });
    await act(async () => rejectRemoval(new Error('write failed')));
    expect(haptics.hapticError).not.toHaveBeenCalled();
    expect(mockQuantum.sheetProps?.actionError).toBeNull();
  });

  // Change 7: the climber's own color reads On the wall but, with nothing to
  // light, a tap would do nothing, so it is no button.
  it.each([
    ['a climb to light', true],
    ['nothing to light', false],
  ] as const)('lets the own active color be picked with %s', async (_case, hasClimb) => {
    mockQuantum.state = {
      ...mockQuantum.state!,
      roster: {
        revision: 1,
        observedAtMs: 0,
        players: [
          {
            userId: '20000000-0000-4000-8000-000000000001',
            routeId: '10000000-0000-4000-8000-000000000001',
            color: 0x00ff00,
            remainingSeconds: 60,
          },
        ],
      },
    };
    if (!hasClimb) {
      mockQuantum.queueClimb = null;
      mockQuantum.target = null;
    }
    await openSheet(vi.fn());
    const ownRow = mockQuantum.sheetProps?.rows[0];
    expect(ownRow?.action.kind).toBe('active');
    expect(ownRow?.canPick).toBe(hasClimb);
  });
});
