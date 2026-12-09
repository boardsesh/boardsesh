// @vitest-environment jsdom
import { act, render, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { BoardPresenceClimb } from '@boardsesh/shared-schema';
import type { BoardSerialConfig } from '@boardsesh/graphql/operations';
import { getMoonboardBluetoothPacket } from '@boardsesh/ble-protocol/moonboard';
import type { ResolvedBoardEntry } from '../../lib/ble/resolve-serials';
import type { BleConnectionEnded, BleConnectionHandle, PickerState } from '../../lib/ble/use-board-bluetooth';
import type { CurrentChangeClock } from '../../lib/ble/stale-current-hold';
import { setHoldColorOverridesPreference } from '../../lib/hold-color-overrides';
import { BleEvidenceCollector } from '../../lib/ble/controller-evidence';
import { upsertDiscoveredDevice } from '../../lib/ble/scan-device-cache';
import type { DiscoveredDevice } from '../../lib/ble/types';

vi.mock('../../lib/spray/use-spray-led-route-sender', () => {
  const sender = { send: async () => null, release: () => undefined };
  return { useSprayLedRouteSender: () => sender };
});

type TestResolvedBoard = { boardId: number };

type BluetoothHookOptions = {
  onConnectSuccess?: (serial: string | null, connection: BleConnectionHandle) => void;
  onConnectionEnded?: (connection: BleConnectionEnded) => void;
  holdsData?: unknown;
  moonboardLightAdjacentHolds?: boolean;
  encodingSignature?: string;
};

function makeConnectionHandle(
  generation: number = 1,
  setIds: string = '1,20',
  setAnalyticsBoardId: (boardId: number) => boolean = () => true,
  boardUuid?: string,
): BleConnectionHandle {
  return {
    generation,
    configIdentity: `kilter:1:10:${setIds}`,
    config: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds, boardUuid },
    setAnalyticsBoardId,
  };
}
type SendFramesToBoard = (
  frames: string,
  mirrored?: boolean,
  signal?: AbortSignal,
  sendContext?: unknown,
) => Promise<boolean | undefined>;

const wallConfirm = vi.hoisted(() => ({
  emitWallConfirm: vi.fn(),
}));

const analytics = vi.hoisted(() => ({
  track: vi.fn(),
}));

const alert = vi.hoisted(() => ({
  alert: vi.fn(),
}));

const appState = vi.hoisted(() => ({ current: 'active' as string }));

const queue = vi.hoisted(() => ({
  currentClimbQueueItem: null as ClimbQueueItem | null,
  items: [] as ClimbQueueItem[],
  // The #4979 hold's clock (`useCurrentChangeClock` in the real provider). Null
  // here means "no clock", which never holds.
  lastCurrentChange: null as CurrentChangeClock | null,
  sessionId: 'session-1' as string | null,
  participantId: 'participant-self' as string | null,
  lastConnectedBoardSerial: null as string | null,
  confirmClimbOnWall: vi.fn(async () => {}),
  reportWallDisconnect: vi.fn(async (_sessionId?: string | null) => {}),
  setSessionBoardSerial: vi.fn(async () => {}),
}));

const bluetooth = vi.hoisted(() => {
  const mock = {
    options: undefined as BluetoothHookOptions | undefined,
    sendFramesToBoardForOptions: null as ((options: BluetoothHookOptions) => SendFramesToBoard) | null,
    state: {
      isConnected: true,
      loading: false,
      connect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      sendFramesToBoard: vi.fn<SendFramesToBoard>(async () => true),
      pickerState: null as PickerState | null,
      reconnectSerialForCurrentBoard: null,
      connectInitialSendRef: {
        current: null as {
          frames: string;
          mirrored: boolean;
          colorSignature: string;
          encodingSignature: string;
        } | null,
      },
      // #4499 off-screen-adopt gate. `false` = let the write through, which is
      // what every test here that isn't specifically about the gate wants.
      consumeBackgroundAdoptSendGate: vi.fn(() => false),
    },
    useBoardBluetooth: vi.fn((options: BluetoothHookOptions) => {
      mock.options = options;
      if (mock.sendFramesToBoardForOptions) {
        return {
          ...mock.state,
          sendFramesToBoard: mock.sendFramesToBoardForOptions(options),
        };
      }
      return mock.state;
    }),
  };
  return mock;
});

const presence = vi.hoisted(() => ({
  enabled: false,
  boardId: null as number | null,
  currentClimb: null as BoardPresenceClimb | null,
  resolveAndBindBoard: vi.fn(async (): Promise<TestResolvedBoard | null> => null),
  resolveAndBindBoardByConfig: vi.fn(async (): Promise<TestResolvedBoard | null> => null),
  resolveAndBindBoardByUuid: vi.fn(async (): Promise<TestResolvedBoard | null> => null),
  reportClimbForBoard: vi.fn(async () => true),
  reportDisconnectForBoard: vi.fn(async () => true),
  reportClearForBoard: vi.fn(async () => true),
  restampBoardMembershipByUuid: vi.fn(async () => true),
  showUndoWallChangeSnackbar: vi.fn(),
}));

type PickerSheetProps = {
  onSelect: (deviceId: string) => void;
};

const pickerSheet = vi.hoisted(() => ({
  props: null as PickerSheetProps | null,
}));

const resolvedBoards = vi.hoisted(() => ({
  value: new Map<string, ResolvedBoardEntry>(),
}));

vi.mock('react-native', () => ({
  Alert: { alert: alert.alert },
  // The provider's picker-telemetry read (getAndroidLocationPermissionState)
  // branches on Platform.OS; 'ios' short-circuits it to null without needing a
  // PermissionsAndroid stub here.
  Platform: { OS: 'ios', Version: 0 },
  AppState: {
    addEventListener: () => ({ remove: vi.fn() }),
    get currentState() {
      return appState.current;
    },
  },
}));

vi.mock('../../settings', async () => {
  const { useState } = await import('react');
  return {
    useSetting: (key: string) => {
      // Mirror the real custom hook: every call owns one state slot. BluetoothProvider
      // invokes its settings unconditionally in a fixed order, so this setter can
      // rerender the provider without a test-only rerender seam.
      const initialValue = key === 'moonboardLightAdjacentHolds' || key === 'disconnectWhenDrivingEnds' ? false : 30;
      return useState(initialValue);
    },
  };
});

vi.mock('@boardsesh/play-view', () => ({
  emitWallConfirm: wallConfirm.emitWallConfirm,
}));

vi.mock('@boardsesh/board-presence-react', () => ({
  useBoardPresenceCurrent: () => ({
    currentClimb: presence.currentClimb,
    previousClimb: null,
    undoTarget: null,
    isLive: true,
  }),
}));

vi.mock('../board-presence-provider', () => ({
  useBoardPresenceControls: () => ({
    enabled: presence.enabled,
    boardId: presence.boardId,
    resolveAndBindBoard: presence.resolveAndBindBoard,
    resolveAndBindBoardByConfig: presence.resolveAndBindBoardByConfig,
    resolveAndBindBoardByUuid: presence.resolveAndBindBoardByUuid,
    reportClimbForBoard: presence.reportClimbForBoard,
    reportDisconnectForBoard: presence.reportDisconnectForBoard,
    reportClearForBoard: presence.reportClearForBoard,
    restampBoardMembershipByUuid: presence.restampBoardMembershipByUuid,
  }),
}));

vi.mock('../queue-snackbar-provider', () => ({
  useQueueSnackbar: () => ({ showUndoWallChangeSnackbar: presence.showUndoWallChangeSnackbar }),
}));

vi.mock('../../lib/climb-to-queue-item', () => ({
  toClimbInput: (climb: { uuid: string }) => ({ uuid: climb.uuid }),
}));

vi.mock('../../lib/ble/use-board-bluetooth', () => ({
  useBoardBluetooth: bluetooth.useBoardBluetooth,
}));

vi.mock('../../lib/ble/resolve-serials', () => ({
  useResolvedBleDeviceBoards: () => resolvedBoards.value,
  resolveBleSerialNumbers: vi.fn(async () => new Map<string, ResolvedBoardEntry>()),
}));

vi.mock('../../lib/ble/bluetooth-status-store', () => ({
  registerBluetoothConnection: vi.fn(() => vi.fn()),
  disconnectAllBluetooth: vi.fn(),
}));

vi.mock('../../lib/haptics', () => ({
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
}));

vi.mock('../../lib/analytics', () => ({
  track: analytics.track,
  capture: analytics.track,
}));

// The provider calls useSetActiveBoard for the "switch to correct config" flow.
// The real hook needs a QueryClientProvider this suite doesn't mount, so stub it.
vi.mock('../../lib/graphql/use-active-board', () => ({
  useSetActiveBoard: () => vi.fn(async () => {}),
  useActiveBoard: () => ({ data: undefined }),
}));

// The recorded-config switch path imports the GraphQL HTTP client, which
// transitively pulls in expo-secure-store (via the auth interceptor) —
// unavailable in the test environment. Short-circuit it; this suite stubs
// useSetActiveBoard and never drives a real board fetch.
vi.mock('../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: vi.fn(async () => ({ board: null })) }),
}));

vi.mock('../../components/ble/DevicePickerSheet', () => ({
  DevicePickerSheet: (props: PickerSheetProps) => {
    pickerSheet.props = props;
    return createElement('div', { 'data-testid': 'device-picker' });
  },
}));

vi.mock('../../components/ble/QuantumBleControlSheet', () => ({ QuantumBleControlSheet: () => null }));
vi.mock('../../components/ble/BleControlSheet', () => ({
  BleControlSheet: ({
    lightAdjacentHoldsEnabled,
    onToggleLightAdjacentHolds,
  }: {
    lightAdjacentHoldsEnabled: boolean;
    onToggleLightAdjacentHolds: (enabled: boolean) => void;
  }) =>
    createElement(
      'button',
      { type: 'button', onClick: () => onToggleLightAdjacentHolds(!lightAdjacentHoldsEnabled) },
      'toggle adjacent holds',
    ),
}));

// `stale-current-hold-kill`, read `!== true` like the real hook.
const flags = vi.hoisted(() => ({ staleCurrentHoldKill: false }));
vi.mock('../feature-flags-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../feature-flags-provider')>()),
  useStaleCurrentHoldEnabled: () => !flags.staleCurrentHoldKill,
}));

vi.mock('../queue-provider', () => ({
  useQueueData: () => ({ currentClimbQueueItem: queue.currentClimbQueueItem }),
  useQueue: () => ({
    sessionId: queue.sessionId,
    state: { currentClimbQueueItem: queue.currentClimbQueueItem, queue: queue.items },
    lastCurrentChange: queue.lastCurrentChange,
  }),
  useQueueActions: () => ({
    setCurrentClimb: vi.fn(),
    getQueueSnapshot: () => ({ currentClimbQueueItem: queue.currentClimbQueueItem, queue: queue.items }),
  }),
  useQueueSessionControls: () => {
    const activeSessionId = queue.sessionId;
    return {
      sessionId: activeSessionId,
      participantId: queue.participantId,
      lastConnectedBoardSerial: queue.lastConnectedBoardSerial,
      confirmClimbOnWall: queue.confirmClimbOnWall,
      reportWallDisconnect: () => queue.reportWallDisconnect(activeSessionId),
      setSessionBoardSerial: queue.setSessionBoardSerial,
    };
  },
}));

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('../toast-provider', () => ({
  useToast: () => ({ showToast: toast.showToast }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));

const boardDetails = vi.hoisted(() => ({
  getBoardRenderData: vi.fn(() => ({
    holdsData: [{ id: 100, mirroredHoldId: 200, cx: 0, cy: 0, r: 1 }],
  })),
}));

vi.mock('../../lib/board-details', () => ({
  getBoardRenderData: boardDetails.getBoardRenderData,
}));

import { BluetoothProvider, useBluetoothContext } from '../bluetooth-provider';
import { BleControlSheetHost } from '../../components/ble/BleControlSheetHost';
import { noteRelayReceipt, clearRelayReceipt } from '../../lib/relay-receipt';
import { readHeldQueueItemUuid } from '../../lib/held-climb-reader';
import { resetLinkEndForTests, takeLinkEnd } from '../../lib/ble/link-end-store';

function makeQueueItem(uuid: string, frames = 'p1r12', mirrored = false): ClimbQueueItem {
  return {
    uuid: `queue-${uuid}`,
    climb: {
      uuid,
      name: `Climb ${uuid}`,
      frames,
      mirrored,
      setter_username: 'setter',
      angle: 40,
      ascensionist_count: 0,
      difficulty: 'V3',
      quality_average: '3.0',
      stars: 3,
      difficulty_error: '0.3',
      benchmark_difficulty: null,
    },
  };
}

function makePresenceClimb(overrides: Partial<BoardPresenceClimb> = {}): BoardPresenceClimb {
  return {
    climbUuid: 'previous-climb',
    queueItemUuid: 'queue-previous-climb',
    name: 'Previous climb',
    grade: 'V4',
    frames: 'previous-frames',
    angle: 35,
    setter: 'setter',
    sentAt: '2026-06-10T00:00:00.000Z',
    seq: 7,
    ...overrides,
  };
}

function renderProvider(children?: ReactNode, angle?: number) {
  return render(
    createElement(BluetoothProvider, {
      angle,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      children: children ?? createElement('div', null),
    }),
  );
}

function rerenderProvider(rerender: (ui: ReturnType<typeof createElement>) => void): void {
  act(() => {
    rerender(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        children: createElement(BluetoothProbe),
      }),
    );
  });
}

function setCurrentOrientation(mirrored: boolean): void {
  const current = queue.currentClimbQueueItem;
  if (!current) {
    throw new Error('Expected a current queue occurrence.');
  }
  const updatedCurrent = { ...current, climb: { ...current.climb, mirrored } };
  queue.currentClimbQueueItem = updatedCurrent;
  queue.items = queue.items.map((occurrence) => (occurrence.uuid === current.uuid ? updatedCurrent : occurrence));
}

function renderMoonboardProvider(children?: ReactNode) {
  return render(
    createElement(BluetoothProvider, {
      boardName: 'moonboard',
      layoutId: 1,
      sizeId: 1,
      setIds: '1',
      children: children ?? createElement('div', null),
    }),
  );
}

let capturedBluetooth: ReturnType<typeof useBluetoothContext> | null = null;

function BluetoothProbe() {
  capturedBluetooth = useBluetoothContext();
  return null;
}

function makeSerialConfig(overrides: Partial<BoardSerialConfig> = {}): BoardSerialConfig {
  return {
    serialNumber: 'SN-1',
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    apiLevel: 3,
    updatedAt: '2026-01-02T00:00:00.000Z',
    boardUuid: null,
    boardSlug: null,
    ...overrides,
  };
}

describe('BluetoothProvider wall-confirm integration', () => {
  beforeEach(async () => {
    await setHoldColorOverridesPreference({});
    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    queue.items = [];
    queue.lastCurrentChange = null;
    flags.staleCurrentHoldKill = false;
    queue.sessionId = 'session-1';
    queue.participantId = 'participant-self';
    queue.lastConnectedBoardSerial = null;
    queue.confirmClimbOnWall.mockClear();
    queue.reportWallDisconnect.mockClear();
    queue.setSessionBoardSerial.mockClear();
    wallConfirm.emitWallConfirm.mockClear();
    analytics.track.mockClear();
    alert.alert.mockClear();
    toast.showToast.mockClear();
    pickerSheet.props = null;
    resolvedBoards.value = new Map();
    bluetooth.options = undefined;
    bluetooth.sendFramesToBoardForOptions = null;
    bluetooth.state.isConnected = true;
    bluetooth.state.loading = false;
    bluetooth.state.pickerState = null;
    bluetooth.state.reconnectSerialForCurrentBoard = null;
    bluetooth.state.disconnect.mockReset();
    bluetooth.state.disconnect.mockResolvedValue(undefined);
    bluetooth.state.sendFramesToBoard.mockReset();
    bluetooth.state.sendFramesToBoard.mockResolvedValue(true);
    bluetooth.state.connectInitialSendRef.current = null;
    bluetooth.state.consumeBackgroundAdoptSendGate.mockReset();
    bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(false);
    bluetooth.useBoardBluetooth.mockClear();
    presence.enabled = false;
    presence.boardId = null;
    presence.currentClimb = null;
    presence.resolveAndBindBoard.mockClear();
    presence.resolveAndBindBoard.mockResolvedValue(null);
    presence.resolveAndBindBoardByConfig.mockClear();
    presence.resolveAndBindBoardByConfig.mockResolvedValue(null);
    presence.resolveAndBindBoardByUuid.mockClear();
    presence.resolveAndBindBoardByUuid.mockResolvedValue(null);
    presence.reportClimbForBoard.mockClear();
    presence.reportClimbForBoard.mockResolvedValue(true);
    presence.reportDisconnectForBoard.mockClear();
    presence.reportDisconnectForBoard.mockResolvedValue(true);
    presence.reportClearForBoard.mockClear();
    presence.reportClearForBoard.mockResolvedValue(true);
    presence.restampBoardMembershipByUuid.mockClear();
    presence.restampBoardMembershipByUuid.mockResolvedValue(true);
    presence.showUndoWallChangeSnackbar.mockClear();
    capturedBluetooth = null;
    appState.current = 'active';
    clearRelayReceipt();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('emits a local wall confirm and notifies party peers after a successful send', async () => {
    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
    });

    expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    expect(queue.confirmClimbOnWall).toHaveBeenCalledWith('climb-1');
  });

  // #4499. A CoreBluetooth state restoration (or a connect parked across
  // suspension and honoured days later) boots React Native in the background,
  // the hook adopts the link, and the auto-sender mounts with the restored queue
  // snapshot and a null dedup signature. The native connect gate keeps the wall
  // dark, but this write would repaint it anyway — the verbatim report.
  it('refuses the first auto-send after adopting a link off screen', async () => {
    bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(true);

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.consumeBackgroundAdoptSendGate).toHaveBeenCalled();
    });
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
    expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
    expect(analytics.track).toHaveBeenCalledWith(
      'BLE Implicit Relight Suppressed',
      expect.objectContaining({ surface: 'js_auto_send', climbUuid: 'climb-1' }),
    );
  });

  // Nothing is recorded as being on the wall when the gate refuses, so the next
  // climb the user picks still writes rather than being deduped into silence.
  it('still writes the next climb after a refused off-screen auto-send', async () => {
    bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(true);

    const { rerender } = renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.consumeBackgroundAdoptSendGate).toHaveBeenCalled();
    });
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();

    // The user opens the app: the hook releases the gate, and they navigate.
    bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(false);
    queue.currentClimbQueueItem = makeQueueItem('climb-2');
    rerender(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        children: createElement('div', null),
      }),
    );

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto', targetQueueItemUuid: 'queue-climb-2' }),
      );
    });
  });

  // #7014: a crewmate's climb reaching the wall through this phone reports how
  // long the app took between hearing about it and writing it, and how long the
  // write took, so a pocketed holder's delay can be split into stages.
  describe('relay stage timings', () => {
    const relayTimedEvents = () =>
      analytics.track.mock.calls.filter(([eventName]) => eventName === 'Climb Relay Write Timed');

    function rerenderKilter(rerender: (ui: ReactNode) => void) {
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
    }

    it('times receipt to write start and the write for a crewmate’s climb', async () => {
      const clock = { now: 0 };
      const performanceNow = vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
      onTestFinished(() => performanceNow.mockRestore());
      const { rerender } = renderProvider();
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self'));

      let finishWrite: (succeeded: boolean) => void = () => {};
      bluetooth.state.sendFramesToBoard.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishWrite = resolve;
          }),
      );

      clock.now = 100;
      noteRelayReceipt({
        eventType: 'CurrentClimbChanged',
        incomingQueueItemUuid: 'queue-climb-2',
        localQueueItemUuid: 'queue-climb-1',
        correlationId: 'corr-peer',
      });
      clock.now = 350;
      appState.current = 'background';
      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      rerenderKilter(rerender);
      await waitFor(() =>
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
          'p1r12',
          false,
          expect.any(AbortSignal),
          expect.objectContaining({ targetQueueItemUuid: 'queue-climb-2' }),
        ),
      );

      clock.now = 400;
      await act(async () => finishWrite(true));

      await waitFor(() => expect(relayTimedEvents()).toHaveLength(1));
      expect(relayTimedEvents()[0][1]).toEqual({
        relayToWriteStartMs: 250,
        writeDurationMs: 50,
        appState: 'background',
        eventType: 'CurrentClimbChanged',
        correlationId: 'corr-peer',
        climbUuid: 'climb-2',
        targetQueueItemUuid: 'queue-climb-2',
        climbBoardType: undefined,
      });
    });

    it('reports nothing for a write this phone started itself', async () => {
      const { rerender } = renderProvider();
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self'));

      // A receipt for a different item is not this write's relay.
      noteRelayReceipt({
        eventType: 'FullSync',
        incomingQueueItemUuid: 'queue-climb-9',
        localQueueItemUuid: 'queue-climb-1',
      });
      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      rerenderKilter(rerender);
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-2', 'self'));

      expect(relayTimedEvents()).toHaveLength(0);
    });

    // The auto-sender can skip a relayed climb (here the off-screen adopt gate)
    // and write it much later on Put on the wall. That wait is the climber's,
    // so it must not come back as relay time.
    it('reports nothing for a relayed climb written long after a skip', async () => {
      const clock = { now: 0 };
      const performanceNow = vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
      onTestFinished(() => performanceNow.mockRestore());
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self'));

      clock.now = 100;
      noteRelayReceipt({
        eventType: 'CurrentClimbChanged',
        incomingQueueItemUuid: 'queue-climb-2',
        localQueueItemUuid: 'queue-climb-1',
      });
      bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(true);
      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );
      await waitFor(() =>
        expect(analytics.track).toHaveBeenCalledWith(
          'BLE Implicit Relight Suppressed',
          expect.objectContaining({ climbUuid: 'climb-2' }),
        ),
      );
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);

      // A minute later the climber taps Put on the wall.
      clock.now = 60_100;
      bluetooth.state.consumeBackgroundAdoptSendGate.mockReturnValue(false);
      act(() => {
        capturedBluetooth?.reassertWall();
      });
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-2', 'self'));

      expect(relayTimedEvents()).toHaveLength(0);
    });

    it('reports nothing when the relayed write fails', async () => {
      const { rerender } = renderProvider();
      await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self'));

      bluetooth.state.sendFramesToBoard.mockResolvedValueOnce(false);
      noteRelayReceipt({
        eventType: 'CurrentClimbChanged',
        incomingQueueItemUuid: 'queue-climb-2',
        localQueueItemUuid: 'queue-climb-1',
      });
      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      rerenderKilter(rerender);
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
      await act(async () => {});

      expect(relayTimedEvents()).toHaveLength(0);
    });
  });

  // #4979 (docs/product/current-climb-outside-queue.md, section 6): when the current
  // climb hasn't changed for 4 h or more, connecting must not light it.
  describe('stale-climb hold', () => {
    const HOUR = 60 * 60 * 1000;

    function rerenderProvider(rerender: (ui: ReturnType<typeof createElement>) => void, children?: ReactNode) {
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: children ?? createElement('div', null),
        }),
      );
    }

    function heldTelemetry() {
      return analytics.track.mock.calls.filter(([event]) => event === 'Board Stale Current Held');
    }

    function releaseTelemetry() {
      return analytics.track.mock.calls.filter(([event]) => event === 'Board Stale Current Released');
    }

    async function settle() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    it('keeps the board dark on connect when the current climb changed 5 h ago, and says so', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      renderProvider(createElement(BluetoothProbe));
      await settle();

      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
      expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
      expect(capturedBluetooth?.staleCurrentHold).toEqual({
        queueItemUuid: 'queue-climb-1',
        lastCurrentChangeAt: queue.lastCurrentChange.changedAt,
      });
      // What a queue sheet tap reads, so a pick of this climb keeps it dark.
      expect(readHeldQueueItemUuid()).toBe('queue-climb-1');
      expect(heldTelemetry()).toEqual([['Board Stale Current Held', { ageHours: 5, scope: 'session' }]]);
    });

    it('lights a climb that became current 1 h ago, as today', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - HOUR };
      renderProvider(createElement(BluetoothProbe));

      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
          'p1r12',
          false,
          expect.any(AbortSignal),
          expect.objectContaining({ sendSource: 'auto', targetQueueItemUuid: 'queue-climb-1' }),
        );
      });
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(heldTelemetry()).toEqual([]);
    });

    it('lights a climb whose clock is still stamped for the previous one (it has just changed)', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-previous', changedAt: Date.now() - 5 * HOUR };
      renderProvider();
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
    });

    it('keeps holding through a reconnect FullSync that rebuilds the same item with the same clock', async () => {
      const changedAt = Date.now() - 3 * 24 * HOUR;
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      // A FullSync gives the item a new identity under the same uuid; the queue
      // provider reseeds the clock from the room's `currentChangedAt`.
      queue.currentClimbQueueItem = makeQueueItem('climb-1');
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt };
      rerenderProvider(rerender, createElement(BluetoothProbe));
      await settle();

      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
      expect(capturedBluetooth?.staleCurrentHold?.queueItemUuid).toBe('queue-climb-1');
      expect(heldTelemetry()).toHaveLength(1);
      expect(releaseTelemetry()).toEqual([]);
    });

    it('releases on Put on the wall: the reassert lights the held climb once', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      renderProvider(createElement(BluetoothProbe));
      await settle();
      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();

      act(() => {
        capturedBluetooth?.reassertWall();
      });

      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(readHeldQueueItemUuid()).toBeNull();
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'relight', scope: 'session' })],
      ]);
    });

    // A press that connects (Light again, the swipe's drive) re-asserts the
    // moment its connect resolves. On Android that is before the link's render
    // commits, so the auto-sender mounts with the bumped nonce already in its
    // props: the press must still light the held climb, in one press.
    it('lights the held climb when the reassert lands in the same render as the link', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      bluetooth.state.isConnected = false;
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      act(() => {
        bluetooth.state.isConnected = true;
        rerenderProvider(rerender, createElement(BluetoothProbe));
        capturedBluetooth?.reassertWall({ carryToConnect: true });
      });

      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(heldTelemetry()).toEqual([]);
      await settle();
      // One write: the carried reassert is spent on this link.
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);

      // The link drops and a plain connect (the bulb) comes straight back: no
      // press asked again, so the hold keeps the climb dark this time.
      act(() => {
        bluetooth.state.isConnected = false;
        rerenderProvider(rerender, createElement(BluetoothProbe));
      });
      act(() => {
        bluetooth.state.isConnected = true;
        rerenderProvider(rerender, createElement(BluetoothProbe));
      });
      await settle();
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      expect(capturedBluetooth?.staleCurrentHold?.queueItemUuid).toBe('queue-climb-1');
    });

    // A reassert with no press behind it (the MoonBoard adjacent-holds toggle in
    // the board sheet, the Live Activity's re-light) carries nothing: a plain
    // connect (the bulb) landing in the same render still keeps the hold.
    it('keeps the hold on a plain connect right after a reassert with no press behind it', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      bluetooth.state.isConnected = false;
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      act(() => {
        bluetooth.state.isConnected = true;
        rerenderProvider(rerender, createElement(BluetoothProbe));
        capturedBluetooth?.reassertWall();
      });
      await settle();

      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
      expect(capturedBluetooth?.staleCurrentHold?.queueItemUuid).toBe('queue-climb-1');
    });

    // A press's carry that no link took within 5 s (the link came up for
    // something else, much later) is spent: that later plain connect keeps the hold.
    it('keeps the hold on a plain connect long after a press asked with no link', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      bluetooth.state.isConnected = false;
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();
      const realNow = Date.now();
      act(() => {
        capturedBluetooth?.reassertWall({ carryToConnect: true });
      });
      const later = vi.spyOn(Date, 'now').mockReturnValue(realNow + 60_000);
      try {
        act(() => {
          bluetooth.state.isConnected = true;
          rerenderProvider(rerender, createElement(BluetoothProbe));
        });
        await settle();
      } finally {
        later.mockRestore();
      }

      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
      expect(capturedBluetooth?.staleCurrentHold?.queueItemUuid).toBe('queue-climb-1');
    });

    it('asks again over a new link with no rendered disconnect, the same as a remount (#4413)', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      renderProvider(createElement(BluetoothProbe));
      await settle();
      act(() => {
        capturedBluetooth?.reassertWall();
      });
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();

      // connect() replaced the live adapter, so isConnected never went false.
      // The mount above fired no onConnectSuccess, so the sender started on the
      // provider's generation 0; handle 2 is therefore a new link.
      await act(async () => {
        bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle(2));
      });
      await settle();

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      expect(capturedBluetooth?.staleCurrentHold?.queueItemUuid).toBe('queue-climb-1');
    });

    it('releases when the current climb changes (a tap, Next or a crewmate pick)', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-2', changedAt: Date.now() };
      rerenderProvider(rerender, createElement(BluetoothProbe));

      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
          'p1r12',
          false,
          expect.any(AbortSignal),
          expect.objectContaining({ targetQueueItemUuid: 'queue-climb-2' }),
        );
      });
      await waitFor(() => expect(capturedBluetooth?.staleCurrentHold).toBeNull());
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'new-current' })],
      ]);
    });

    it('never holds a climb this connection already lit, even once it sits current past 4 h', async () => {
      const realNow = Date.now();
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(realNow);
      try {
        queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: realNow - HOUR };
        const { rerender } = renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

        // Four more hours on the same climb, then a hold-colour change re-pushes it.
        nowSpy.mockReturnValue(realNow + 4 * HOUR);
        await act(async () => {
          await setHoldColorOverridesPreference({ HAND: '#123456' });
        });
        rerenderProvider(rerender, createElement(BluetoothProbe));

        await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
        expect(capturedBluetooth?.staleCurrentHold).toBeNull();
        expect(heldTelemetry()).toEqual([]);
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('lights as before and shows nothing with stale-current-hold-kill on', async () => {
      flags.staleCurrentHoldKill = true;
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      renderProvider(createElement(BluetoothProbe));

      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(heldTelemetry()).toEqual([]);
    });

    it('lights the held climb when stale-current-hold-kill comes on while the hold stands', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();
      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();

      // Flags reload on foreground: nothing else about the queue changes.
      flags.staleCurrentHoldKill = true;
      rerenderProvider(rerender, createElement(BluetoothProbe));

      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'kill-switch' })],
      ]);
    });

    it('releases with reopen and lights when the climber opens the held climb again', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();
      expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();

      // The queue provider restarts the clock for the same uuid; the item
      // itself keeps its identity, so only the clock can re-run the gate.
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() };
      rerenderProvider(rerender, createElement(BluetoothProbe));

      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      // The hold ends once the write lands, not when it starts.
      await waitFor(() => expect(capturedBluetooth?.staleCurrentHold).toBeNull());
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'reopen' })],
      ]);
    });

    it('ends the hold when the held climb leaves the wall slot (removed, or the queue cleared)', async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      queue.currentClimbQueueItem = null;
      queue.lastCurrentChange = { queueItemUuid: null, changedAt: Date.now() };
      rerenderProvider(rerender, createElement(BluetoothProbe));
      await settle();

      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'new-current' })],
      ]);
    });

    it("keeps the hold standing while the next climb's write fails", async () => {
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();

      // A new current climb whose write fails: the old hold is not over yet,
      // and nothing reports a second hold.
      bluetooth.state.sendFramesToBoard.mockResolvedValueOnce(false);
      queue.currentClimbQueueItem = makeQueueItem('climb-2');
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-2', changedAt: Date.now() };
      rerenderProvider(rerender, createElement(BluetoothProbe));
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
      await settle();

      expect(releaseTelemetry()).toEqual([]);
      expect(heldTelemetry()).toHaveLength(1);
    });

    it('ends the hold when the board disconnects', async () => {
      queue.sessionId = null;
      queue.lastCurrentChange = { queueItemUuid: 'queue-climb-1', changedAt: Date.now() - 5 * HOUR };
      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await settle();
      expect(heldTelemetry()).toEqual([['Board Stale Current Held', { ageHours: 5, scope: 'solo' }]]);

      bluetooth.state.isConnected = false;
      rerenderProvider(rerender, createElement(BluetoothProbe));
      await settle();

      expect(capturedBluetooth?.staleCurrentHold).toBeNull();
      expect(releaseTelemetry()).toEqual([
        ['Board Stale Current Released', expect.objectContaining({ reason: 'disconnect', scope: 'solo' })],
      ]);
    });
  });

  // 2.7: auto-disconnect is gone. The board is let go only when a drive ends
  // with Disconnect Bluetooth when driving ends on (`DriveModeWatcher`); the
  // provider itself never lets go on a timer, and says nothing about it.
  describe('with no timer of its own', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
      queue.currentClimbQueueItem = null;
    });

    it('keeps the board through ten idle minutes', () => {
      renderProvider(createElement(BluetoothProbe));
      act(() => {
        vi.advanceTimersByTime(10 * 60_000);
      });
      expect(bluetooth.state.disconnect).not.toHaveBeenCalled();
      expect(toast.showToast).not.toHaveBeenCalled();
    });
  });

  it('writes updated MoonBoard packets when the control sheet toggles adjacent holds', async () => {
    queue.currentClimbQueueItem = makeQueueItem('moon-climb', 'p1r42');
    const adapterWrite = vi.fn(async (_packet: Uint8Array) => {});
    bluetooth.sendFramesToBoardForOptions = (options) => async (frames) => {
      const { packet } = getMoonboardBluetoothPacket(frames, 18, {
        lightAdjacentHolds: options.moonboardLightAdjacentHolds,
      });
      await adapterWrite(packet);
      return true;
    };

    const { getByText } = renderMoonboardProvider(
      createElement(BleControlSheetHost, { visible: true, onClose: vi.fn() }),
    );

    await waitFor(() => {
      expect(adapterWrite).toHaveBeenCalledTimes(1);
    });
    expect(new TextDecoder().decode(adapterWrite.mock.calls[0]?.[0])).toBe('l#S0#');

    fireEvent.click(getByText('toggle adjacent holds'));

    await waitFor(() => {
      expect(adapterWrite).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.options?.moonboardLightAdjacentHolds).toBe(true);
    expect(new TextDecoder().decode(adapterWrite.mock.calls[1]?.[0])).toBe('~Dl#S0#');

    fireEvent.click(getByText('toggle adjacent holds'));

    await waitFor(() => {
      expect(adapterWrite).toHaveBeenCalledTimes(3);
    });
    expect(bluetooth.options?.moonboardLightAdjacentHolds).toBe(false);
    expect(new TextDecoder().decode(adapterWrite.mock.calls[2]?.[0])).toBe('l#S0#');
  });

  it('re-sends an unchanged MoonBoard climb when the encoding preference changes without a reassert', async () => {
    queue.currentClimbQueueItem = makeQueueItem('moon-climb', 'p1r42');
    const adapterWrite = vi.fn(async (_packet: Uint8Array) => {});
    bluetooth.sendFramesToBoardForOptions = (options) => async (frames) => {
      const { packet } = getMoonboardBluetoothPacket(frames, 18, {
        lightAdjacentHolds: options.moonboardLightAdjacentHolds,
      });
      await adapterWrite(packet);
      return true;
    };

    renderMoonboardProvider(createElement(BluetoothProbe));

    await waitFor(() => {
      expect(adapterWrite).toHaveBeenCalledTimes(1);
    });
    expect(new TextDecoder().decode(adapterWrite.mock.calls[0]?.[0])).toBe('l#S0#');

    act(() => {
      capturedBluetooth?.setMoonboardLightAdjacentHolds(true);
    });

    await waitFor(() => {
      expect(adapterWrite).toHaveBeenCalledTimes(2);
    });
    expect(new TextDecoder().decode(adapterWrite.mock.calls[1]?.[0])).toBe('~Dl#S0#');
  });

  it('queues the new MoonBoard encoding while the previous write is still in flight', async () => {
    queue.currentClimbQueueItem = makeQueueItem('moon-climb', 'p1r42');
    const encodingAttempts: boolean[] = [];
    let resolveFirstWrite: ((writeSucceeded: boolean) => void) | undefined;
    bluetooth.sendFramesToBoardForOptions = (options) => async () => {
      encodingAttempts.push(options.moonboardLightAdjacentHolds ?? false);
      if (encodingAttempts.length === 1) {
        return new Promise<boolean>((resolve) => {
          resolveFirstWrite = resolve;
        });
      }
      return true;
    };

    renderMoonboardProvider(createElement(BluetoothProbe));

    await waitFor(() => {
      expect(encodingAttempts).toEqual([false]);
    });

    act(() => {
      capturedBluetooth?.setMoonboardLightAdjacentHolds(true);
    });
    expect(encodingAttempts).toEqual([false]);

    await act(async () => {
      resolveFirstWrite?.(true);
    });

    await waitFor(() => {
      expect(encodingAttempts).toEqual([false, true]);
    });

    act(() => {
      capturedBluetooth?.setMoonboardLightAdjacentHolds(false);
    });

    await waitFor(() => {
      expect(encodingAttempts).toEqual([false, true, false]);
    });
  });

  it('does not re-send an Aurora climb when the MoonBoard-only preference changes', async () => {
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);

    renderProvider(createElement(BluetoothProbe));

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    });

    act(() => {
      capturedBluetooth?.setMoonboardLightAdjacentHolds(true);
    });

    await waitFor(() => {
      expect(bluetooth.options?.moonboardLightAdjacentHolds).toBe(true);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
  });

  it('uses confirmed session mirroring for automatic writes and relighting', async () => {
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);
    queue.currentClimbQueueItem = makeQueueItem('climb-1', 'p1r12', true);
    renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[0]?.[1]).toBe(true);
    await act(async () => {
      await capturedBluetooth?.relightPresenceClimb(makePresenceClimb({ climbUuid: 'climb-1', frames: 'p1r12' }));
    });
    expect(bluetooth.state.sendFramesToBoard.mock.calls.at(-1)?.[1]).toBe(true);
  });

  it.each([null, 'session-1'])('re-pushes the committed orientation for session %s', async (sessionId) => {
    queue.sessionId = sessionId;
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[0]?.[1]).toBe(false);

    setCurrentOrientation(true);
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
      'p1r12',
      true,
      expect.anything(),
      expect.anything(),
    );

    setCurrentOrientation(false);
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(3));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
      'p1r12',
      false,
      expect.anything(),
      expect.anything(),
    );
  });

  it('deduplicates a mirrored occurrence when the same state is broadcast again', async () => {
    queue.sessionId = null;
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

    setCurrentOrientation(true);
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));

    queue.currentClimbQueueItem = makeQueueItem('climb-1', 'p1r12', true);
    rerenderProvider(rerender);
    await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(3));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
    expect(bluetooth.state.sendFramesToBoard.mock.calls.at(-1)?.[1]).toBe(true);
  });

  it('keeps same-climb occurrences independent and restores a history occurrence on replay', async () => {
    queue.sessionId = null;
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);
    const mirroredOccurrence = makeQueueItem('climb-1', 'p1r12', true);
    const originalOccurrence = { ...makeQueueItem('climb-1'), uuid: 'queue-climb-1-repeat' };
    queue.items = [mirroredOccurrence, originalOccurrence];
    queue.currentClimbQueueItem = mirroredOccurrence;
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[0]?.[1]).toBe(true);

    queue.currentClimbQueueItem = originalOccurrence;
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[1]?.[1]).toBe(false);

    queue.currentClimbQueueItem = mirroredOccurrence;
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(3));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[2]?.[1]).toBe(true);
    expect(queue.items.map((occurrence) => occurrence.climb.mirrored)).toEqual([true, false]);
  });

  it('sends a new climb using its own original orientation', async () => {
    queue.sessionId = null;
    bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
      bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);
    queue.currentClimbQueueItem = makeQueueItem('climb-1', 'p1r12', true);
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

    queue.currentClimbQueueItem = makeQueueItem('climb-2', 'p2r12');
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
      'p2r12',
      false,
      expect.anything(),
      expect.anything(),
    );
  });

  it('restores the saved mirrored orientation after reconnecting', async () => {
    queue.sessionId = null;
    queue.currentClimbQueueItem = makeQueueItem('climb-1', 'p1r12', true);
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

    bluetooth.state.isConnected = false;
    rerenderProvider(rerender);
    bluetooth.state.isConnected = true;
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard.mock.calls.at(-1)?.[1]).toBe(true);
  });

  it('does not write again when the orientation is restated unchanged', async () => {
    queue.sessionId = null;
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

    setCurrentOrientation(false);
    rerenderProvider(rerender);
    await waitFor(() => expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
  });

  it('un-flips a queue occurrence that was mirrored by default', async () => {
    queue.sessionId = null;
    queue.currentClimbQueueItem = makeQueueItem('tick-climb', 'p9r12', true);
    const { rerender } = renderProvider(createElement(BluetoothProbe));
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));
    expect(bluetooth.state.sendFramesToBoard.mock.calls[0]?.[1]).toBe(true);

    setCurrentOrientation(false);
    rerenderProvider(rerender);
    await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2));
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
      'p9r12',
      false,
      expect.anything(),
      expect.anything(),
    );
  });

  it('skips the duplicate send when connect() already wrote the same frames, but still confirms', async () => {
    // connect(initialFrames) wrote the current climb before the AutoSender
    // mounted; the seed must suppress the byte-identical re-send (and its
    // doubled haptic) while still confirming the wall state.
    bluetooth.state.connectInitialSendRef.current = {
      frames: 'p1r12',
      mirrored: false,
      colorSignature: 'default',
      encodingSignature: 'default',
    };

    renderProvider();

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    });

    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
    // One-shot: the seed is consumed on first pickup.
    expect(bluetooth.state.connectInitialSendRef.current).toBeNull();
  });

  it('still sends when connect() wrote different frames than the current climb', async () => {
    // e.g. the create-climb editor connected with its in-progress frames; the
    // queue's current climb differs, so the AutoSender must not be suppressed.
    bluetooth.state.connectInitialSendRef.current = {
      frames: 'p9r15',
      mirrored: false,
      colorSignature: 'default',
      encodingSignature: 'default',
    };

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
    });
    expect(bluetooth.state.connectInitialSendRef.current).toBeNull();
  });

  it('does not suppress a MoonBoard send when the connect seed used different encoding', async () => {
    queue.currentClimbQueueItem = makeQueueItem('moon-climb', 'p1r42');
    bluetooth.state.connectInitialSendRef.current = {
      frames: 'p1r42',
      mirrored: false,
      colorSignature: 'default',
      encodingSignature: 'moonboard:adjacent-holds',
    };

    renderMoonboardProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r42',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
    });
    expect(bluetooth.state.connectInitialSendRef.current).toBeNull();
  });

  it('re-lights the unchanged climb when a new link opens with no rendered disconnect (#4413)', async () => {
    // The reported shape: the app already renders `isConnected`, so a connect
    // that completes flips nothing, the AutoSender is never remounted, and its
    // dedup still claims this climb is up there. Over a new link the wall may
    // show another climber's climb, so JS has to write again.
    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    });

    // beforeEach renders connected with no onConnectSuccess, so the sender is on
    // the provider's generation 0 here and handle 2 reads as a new link.
    await act(async () => {
      bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle(2));
    });

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenNthCalledWith(
      2,
      'p1r12',
      false,
      expect.any(AbortSignal),
      expect.objectContaining({ sendSource: 'auto' }),
    );

    // Still the same link, so the sender settles back into dedup.
    await act(async () => {
      bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle(2));
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
  });

  it('re-lights the climb when the new link opened while the queue was empty (#4413)', async () => {
    // The drain effect returns early on an empty queue, before it reads the
    // generation, so the link change has to stay pending until a climb comes
    // back. It is the same climb as before the link change, so only that
    // pending change stops the old link's dedup signature eating this write.
    const providerElement = () =>
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        children: createElement('div', null),
      });
    const settle = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    const { rerender } = render(providerElement());
    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    });

    queue.currentClimbQueueItem = null;
    rerender(providerElement());
    await settle();

    await act(async () => {
      bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle(2));
    });
    await settle();
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);

    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    rerender(providerElement());

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenNthCalledWith(
      2,
      'p1r12',
      false,
      expect.any(AbortSignal),
      expect.objectContaining({ sendSource: 'auto' }),
    );
  });

  it('keeps suppressing the duplicate when the new link wrote the climb itself', async () => {
    // A reconnect that DID carry initialFrames already put these frames on the
    // wall, so the link change must not cost a redundant full-frame write plus
    // a second success haptic. The seed block runs after the link-change reset,
    // which is why that reset clears the signature rather than forcing a write.
    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    });

    bluetooth.state.connectInitialSendRef.current = {
      frames: 'p1r12',
      mirrored: false,
      colorSignature: 'default',
      encodingSignature: 'default',
    };
    await act(async () => {
      bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle(2));
    });

    await waitFor(() => {
      expect(bluetooth.state.connectInitialSendRef.current).toBeNull();
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
  });

  it('keeps the local wall confirm in solo mode without sending a session mutation', async () => {
    queue.sessionId = null;

    renderProvider();

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    });

    expect(queue.confirmClimbOnWall).not.toHaveBeenCalled();
  });

  it('auto-sends shared climb updates while connected regardless of party role', async () => {
    // Holder model (always-take): the auto-sender mounts on isConnected alone —
    // there is no driver/preview write-gate. Any connected member writes the wall
    // and becomes the board's connection holder. (Replaces the old "non-driver
    // does not auto-send" / "starts on becoming driver" / "aborts on losing wall
    // control" driver-gated tests.)

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
    });
    expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    expect(queue.confirmClimbOnWall).toHaveBeenCalledWith('climb-1');
  });

  it('re-sends the current climb when hold colours change during an in-flight auto-send', async () => {
    let resolveWrite: ((value: boolean) => void) | undefined;
    bluetooth.state.sendFramesToBoard
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveWrite = resolve;
          }),
      )
      .mockResolvedValue(true);

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await setHoldColorOverridesPreference({ HAND: '#123456' });
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveWrite?.(true);
    });

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenNthCalledWith(
      2,
      'p1r12',
      false,
      expect.any(AbortSignal),
      expect.objectContaining({ sendSource: 'auto' }),
    );
  });

  it('keeps auto-sending while a restored session is waiting for JOIN to resolve identity', async () => {
    // Simulate the pre-JOIN window: sessionId is restored from storage (truthy)
    // but participantId is still null because JOIN hasn't returned yet. The
    // auto-sender mounts on isConnected alone (always-live), so it writes the
    // wall immediately without waiting on identity.
    queue.sessionId = 'session-1';
    queue.participantId = null;

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
    });
    expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    expect(queue.confirmClimbOnWall).toHaveBeenCalledWith('climb-1');
  });

  it('does not confirm the wall when the BLE write fails', async () => {
    bluetooth.state.sendFramesToBoard.mockResolvedValue(false);

    renderProvider();

    await waitFor(() => {
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledOnce();
    });

    expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
    expect(queue.confirmClimbOnWall).not.toHaveBeenCalled();
  });

  it('re-emits wall confirm on byte-identical duplicate broadcasts without another BLE write', async () => {
    const firstItem = makeQueueItem('climb-1');
    queue.currentClimbQueueItem = firstItem;
    const { rerender } = renderProvider();

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(1);
    });

    queue.currentClimbQueueItem = { ...firstItem };
    rerender(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        children: createElement('div', null),
      }),
    );

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(2);
    });

    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    expect(queue.confirmClimbOnWall).toHaveBeenCalledTimes(2);
  });

  it('does not double-report byte-identical wall confirms while the first report is pending', async () => {
    presence.enabled = true;
    presence.boardId = 99;
    queue.sessionId = null;
    const firstItem = makeQueueItem('climb-1');
    queue.currentClimbQueueItem = firstItem;
    let resolveReport: (value: boolean) => void = () => {};
    presence.reportClimbForBoard.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveReport = resolve;
      }),
    );

    const { rerender } = renderProvider();

    await waitFor(() => {
      expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    });

    queue.currentClimbQueueItem = { ...firstItem };
    rerender(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        children: createElement('div', null),
      }),
    );

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveReport(true);
    });
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it('does not re-report a byte-identical wall confirm after acceptance while waiting for the live echo', async () => {
    presence.enabled = true;
    presence.boardId = 99;
    presence.currentClimb = null;
    queue.sessionId = null;
    const firstItem = makeQueueItem('climb-1');
    queue.currentClimbQueueItem = firstItem;
    const { rerender } = renderProvider();

    // Wait on the report itself (like the pending-report test above) — the
    // BoardClimbReported track call this used to wait on was removed in the
    // PostHog noise cleanup (054be4d55).
    await waitFor(() => {
      expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    });

    queue.currentClimbQueueItem = { ...firstItem };
    rerender(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        children: createElement('div', null),
      }),
    );

    await waitFor(() => {
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(2);
    });
    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it('stores a newly connected board serial on active sessions', () => {
    renderProvider();

    bluetooth.options?.onConnectSuccess?.('SERIAL-1', makeConnectionHandle());

    expect(queue.setSessionBoardSerial).toHaveBeenCalledWith('SERIAL-1');
    expect(analytics.track).toHaveBeenCalledWith('Session Board Serial Set', {
      mode: 'party',
      previousSerialKnown: false,
      boardLayout: 'kilter',
      boardId: undefined,
    });
  });

  it('suppresses board serial writes outside sessions or when the serial is unchanged', () => {
    queue.sessionId = null;
    renderProvider();

    bluetooth.options?.onConnectSuccess?.('SERIAL-1', makeConnectionHandle());
    expect(queue.setSessionBoardSerial).not.toHaveBeenCalled();

    queue.sessionId = 'session-1';
    queue.lastConnectedBoardSerial = 'SERIAL-1';
    cleanup();
    renderProvider();

    bluetooth.options?.onConnectSuccess?.('SERIAL-1', makeConnectionHandle());
    expect(queue.setSessionBoardSerial).not.toHaveBeenCalled();
  });

  it('threads the active board holds into the hook so mirrored sends can convert', () => {
    render(
      createElement(BluetoothProvider, {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '26, 27',
        children: createElement('div', null),
      }),
    );

    expect(boardDetails.getBoardRenderData).toHaveBeenCalledWith({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: [26, 27],
    });
    expect((bluetooth.options as { holdsData?: unknown } | undefined)?.holdsData).toEqual([
      { id: 100, mirroredHoldId: 200, cx: 0, cy: 0, r: 1 },
    ]);
  });

  describe('board-presence wiring (flag on)', () => {
    async function settleReports() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }

    function deferredBoolean() {
      let resolve: (value: boolean) => void = () => {};
      const promise = new Promise<boolean>((resolvePromise) => {
        resolve = resolvePromise;
      });
      return { promise, resolve };
    }

    it('resolves+binds the board on connect with the active board config', () => {
      presence.enabled = true;
      renderProvider();

      bluetooth.options?.onConnectSuccess?.('SERIAL-1', makeConnectionHandle());

      expect(presence.resolveAndBindBoard).toHaveBeenCalledWith({
        serial: 'SERIAL-1',
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        selectedBoardUuid: null,
      });
    });

    it('sends the selected board along so the serial cannot move the feed off the wall the user picked', () => {
      presence.enabled = true;
      const boardUuid = '33333333-3333-4333-8333-333333333333';
      render(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          boardUuid,
          children: createElement('div', null),
        }),
      );

      bluetooth.options?.onConnectSuccess?.(
        'SERIAL-1',
        makeConnectionHandle(1, '1,20', () => true, boardUuid),
      );

      expect(presence.resolveAndBindBoard).toHaveBeenCalledWith(
        expect.objectContaining({ serial: 'SERIAL-1', selectedBoardUuid: boardUuid }),
      );
    });

    it('resolves against the immutable connection snapshot after the rendered route changes', () => {
      presence.enabled = true;
      const connection = makeConnectionHandle();
      const { rerender } = renderProvider();
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'tension',
          layoutId: 8,
          sizeId: 12,
          setIds: '3,4',
          children: createElement('div', null),
        }),
      );

      act(() => {
        bluetooth.options?.onConnectSuccess?.('SERIAL-1', connection);
      });

      expect(presence.resolveAndBindBoard).toHaveBeenCalledWith({
        serial: 'SERIAL-1',
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        selectedBoardUuid: null,
      });
    });

    it('attaches a cached board binding to a reconnect generation and releases that holder on disconnect', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.resolveAndBindBoard.mockResolvedValueOnce({ boardId: 99 });
      bluetooth.state.isConnected = false;
      let attachedBoardId: number | undefined;
      const connection = makeConnectionHandle(2, '1,20', (boardId) => {
        attachedBoardId = boardId;
        return true;
      });
      const { rerender } = renderProvider();

      act(() => {
        bluetooth.options?.onConnectSuccess?.('SERIAL-1', connection);
      });
      await waitFor(() => {
        expect(attachedBoardId).toBe(99);
      });

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
          99,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
      });

      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'unexpected',
          disconnectTrigger: 'link_drop',
          connectionDurationSec: 8,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          boardId: attachedBoardId,
          inSession: true,
        });
      });

      expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(99);
    });

    it('does not attach a rendered board id when the connection resolver returns null', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      let finishResolve: (binding: TestResolvedBoard | null) => void = () => {};
      presence.resolveAndBindBoard.mockReturnValueOnce(
        new Promise((resolve) => {
          finishResolve = resolve;
        }),
      );
      const setAnalyticsBoardId = vi.fn(() => true);
      renderProvider();

      act(() => {
        bluetooth.options?.onConnectSuccess?.('DIFFERENT-SERIAL', makeConnectionHandle(2, '1,20', setAnalyticsBoardId));
      });
      await act(async () => {
        finishResolve(null);
      });

      expect(setAnalyticsBoardId).not.toHaveBeenCalled();
      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'unexpected',
          disconnectTrigger: 'link_drop',
          connectionDurationSec: 3,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: false,
        });
      });
      expect(presence.reportDisconnectForBoard).not.toHaveBeenCalled();
    });

    it('does NOT resolve the board on connect when the flag is off', () => {
      presence.enabled = false;
      renderProvider();

      bluetooth.options?.onConnectSuccess?.('SERIAL-1', makeConnectionHandle());

      expect(presence.resolveAndBindBoard).not.toHaveBeenCalled();
    });

    it('uses config fallback when connect succeeds without a serial', () => {
      presence.enabled = true;
      renderProvider();

      bluetooth.options?.onConnectSuccess?.(null, makeConnectionHandle());

      expect(presence.resolveAndBindBoard).not.toHaveBeenCalled();
      expect(presence.resolveAndBindBoardByConfig).toHaveBeenCalledWith({
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
      });
      expect(queue.setSessionBoardSerial).not.toHaveBeenCalled();
    });

    it('keeps a serial-less saved MoonBoard on its own named presence feed', async () => {
      presence.enabled = true;
      queue.currentClimbQueueItem = null;
      const boardUuid = '803099ab-30ae-45e4-82e3-6bb2744af255';
      presence.resolveAndBindBoardByUuid.mockResolvedValue({ boardId: 1511371 });
      const setAnalyticsBoardId = vi.fn(() => true);
      const connection: BleConnectionHandle = {
        ...makeConnectionHandle(2, '5,6,7,8,9,10', setAnalyticsBoardId, boardUuid),
        config: { boardName: 'moonboard', layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10', boardUuid },
        advertisedBoardType: 'moonboard',
      };
      render(createElement(BluetoothProvider, { ...connection.config, children: null }));

      act(() => bluetooth.options?.onConnectSuccess?.(null, connection));

      expect(presence.resolveAndBindBoardByUuid).toHaveBeenCalledExactlyOnceWith({ boardUuid });
      expect(presence.resolveAndBindBoardByConfig).not.toHaveBeenCalled();
      expect(presence.resolveAndBindBoard).not.toHaveBeenCalled();
      await waitFor(() => expect(setAnalyticsBoardId).toHaveBeenCalledExactlyOnceWith(1511371));
      expect(queue.setSessionBoardSerial).not.toHaveBeenCalled();
    });

    it('keeps geometry-only serial-less boards on the shared config fallback', () => {
      presence.enabled = true;
      const connection: BleConnectionHandle = {
        ...makeConnectionHandle(),
        config: { boardName: 'moonboard', layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10', boardUuid: '' },
      };
      render(createElement(BluetoothProvider, { ...connection.config, children: null }));

      bluetooth.options?.onConnectSuccess?.(null, connection);

      expect(presence.resolveAndBindBoardByUuid).not.toHaveBeenCalled();
      expect(presence.resolveAndBindBoardByConfig).toHaveBeenCalledExactlyOnceWith({
        boardType: 'moonboard',
        layoutId: 3,
        sizeId: 1,
        setIds: '5,6,7,8,9,10',
      });
    });

    it.each(['null', 'rejected'] as const)(
      'does not replace a failed named feed with shared history (%s)',
      async (failure) => {
        presence.enabled = true;
        queue.currentClimbQueueItem = null;
        const boardUuid = '803099ab-30ae-45e4-82e3-6bb2744af255';
        if (failure === 'rejected') {
          presence.resolveAndBindBoardByUuid.mockRejectedValue(new Error('not allowed'));
        }
        const setAnalyticsBoardId = vi.fn(() => true);
        const connection = makeConnectionHandle(2, '1,20', setAnalyticsBoardId, boardUuid);
        render(createElement(BluetoothProvider, { ...connection.config, children: null }));

        await act(async () => bluetooth.options?.onConnectSuccess?.(null, connection));

        expect(presence.resolveAndBindBoardByUuid).toHaveBeenCalledExactlyOnceWith({ boardUuid });
        expect(presence.resolveAndBindBoardByConfig).not.toHaveBeenCalled();
        expect(setAnalyticsBoardId).not.toHaveBeenCalled();
      },
    );

    it.each([null, 'SERIAL-OLD'])(
      'uses the connection-captured saved UUID after a same-layout board switch (%s)',
      (serial) => {
        presence.enabled = true;
        const oldUuid = '33333333-3333-4333-8333-333333333333';
        const newUuid = '44444444-4444-4444-8444-444444444444';
        const connection = makeConnectionHandle(2, '1,20', () => false, oldUuid);
        const { rerender } = render(createElement(BluetoothProvider, { ...connection.config, children: null }));
        rerender(createElement(BluetoothProvider, { ...connection.config, boardUuid: newUuid, children: null }));

        bluetooth.options?.onConnectSuccess?.(serial, connection);

        if (serial) {
          expect(presence.resolveAndBindBoard).toHaveBeenCalledWith(
            expect.objectContaining({ selectedBoardUuid: oldUuid }),
          );
          expect(presence.resolveAndBindBoardByUuid).not.toHaveBeenCalled();
        } else {
          expect(presence.resolveAndBindBoardByUuid).toHaveBeenCalledExactlyOnceWith({ boardUuid: oldUuid });
        }
        expect(presence.resolveAndBindBoardByConfig).not.toHaveBeenCalled();
      },
    );

    it('does not attach a late named-feed resolution to a retired connection generation', async () => {
      presence.enabled = true;
      queue.currentClimbQueueItem = null;
      const boardUuid = '803099ab-30ae-45e4-82e3-6bb2744af255';
      let finishResolve: (binding: TestResolvedBoard | null) => void = () => {};
      presence.resolveAndBindBoardByUuid.mockReturnValue(
        new Promise((resolve) => {
          finishResolve = resolve;
        }),
      );
      const setAnalyticsBoardId = vi.fn(() => false);
      const connection = makeConnectionHandle(2, '1,20', setAnalyticsBoardId, boardUuid);
      render(createElement(BluetoothProvider, { ...connection.config, children: null }));
      act(() => bluetooth.options?.onConnectSuccess?.(null, connection));

      await act(async () => finishResolve({ boardId: 1511371 }));

      expect(setAnalyticsBoardId).toHaveBeenCalledExactlyOnceWith(1511371);
      expect(presence.resolveAndBindBoardByConfig).not.toHaveBeenCalled();
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
    });

    it('reports the lit climb to the wall on wall-confirm in a SOLO flow without showing an unarmed Undo snackbar', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      queue.sessionId = null;

      renderProvider();

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
        99,
        { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
        40,
      );
      expect(queue.confirmClimbOnWall).not.toHaveBeenCalled();

      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    describe('Turn off all lights (#7015)', () => {
      const litClimbOneEcho = () =>
        makePresenceClimb({ climbUuid: 'climb-1', queueItemUuid: 'queue-climb-1', frames: 'p1r12', seq: 8 });

      it('tells the feed the wall went dark once the LEDs are off, keeping the link', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        let cleared: boolean | undefined;
        await act(async () => {
          cleared = await capturedBluetooth?.turnOffAllLights();
        });

        expect(cleared).toBe(true);
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
          '',
          false,
          undefined,
          expect.objectContaining({ sendSource: 'clear' }),
        );
        expect(presence.reportClearForBoard).toHaveBeenCalledExactlyOnceWith(99);
        expect(presence.reportDisconnectForBoard).not.toHaveBeenCalled();
        expect(bluetooth.state.disconnect).not.toHaveBeenCalled();
      });

      it('reports nothing when the clear never reached the board', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));
        bluetooth.state.sendFramesToBoard.mockResolvedValueOnce(false);

        let cleared: boolean | undefined;
        await act(async () => {
          cleared = await capturedBluetooth?.turnOffAllLights();
        });

        expect(cleared).toBe(false);
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();
      });

      it('reports the same climb again when it is put back on the wall', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        presence.currentClimb = litClimbOneEcho();
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        // The feed now reads the wall as dark.
        presence.currentClimb = null;
        act(() => {
          capturedBluetooth?.reassertWall();
        });

        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2));
        expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
          99,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
      });

      // Fable review, finding 1: the auto-sender's dedup still named the cleared
      // climb, so a drain re-run that didn't write re-reported it as lit.
      it('does not re-report the turned-off climb when the drain re-runs without writing', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        const { rerender } = renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        presence.currentClimb = null;
        wallConfirm.emitWallConfirm.mockClear();
        queue.confirmClimbOnWall.mockClear();
        const writesAfterClear = bluetooth.state.sendFramesToBoard.mock.calls.length;
        // A crew FullSync hands the same occurrence back as a new object.
        const current = queue.currentClimbQueueItem;
        if (!current) {
          throw new Error('Expected a current queue occurrence.');
        }
        queue.currentClimbQueueItem = { ...current, climb: { ...current.climb } };
        rerenderProvider(rerender);
        await settleReports();

        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
        expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
        expect(queue.confirmClimbOnWall).not.toHaveBeenCalled();
        // The wall stays dark: no write either.
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(writesAfterClear);
      });

      // Fable review, finding 2.
      it('drops the clear report when the link changes while the clear is being written', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));
        const clearWrite = deferredBoolean();
        bluetooth.state.sendFramesToBoard.mockImplementationOnce(() => clearWrite.promise);

        let cleared: Promise<boolean> | undefined;
        act(() => {
          cleared = capturedBluetooth?.turnOffAllLights();
        });
        act(() => {
          bluetooth.options?.onConnectSuccess?.('SN-2', makeConnectionHandle(2));
        });
        await act(async () => {
          clearWrite.resolve(true);
        });

        await expect(cleared).resolves.toBe(false);
        await settleReports();
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();
      });

      // Fable review, finding 3: an anonymous holder loses membership on a socket reconnect.
      it('re-stamps membership once and retries a clear the server refused', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        presence.reportClearForBoard.mockResolvedValueOnce(false);
        render(
          createElement(BluetoothProvider, {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            boardUuid: 'board-uuid-1',
            children: createElement(BluetoothProbe),
          }),
        );
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });

        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(2));
        expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledExactlyOnceWith({ boardUuid: 'board-uuid-1' });
      });

      // Backend review: seqs are numbered in allocation order, so a set and a
      // clear must not be in flight together.
      it('waits for a climb report in flight before reporting the clear', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        const climbReport = deferredBoolean();
        presence.reportClimbForBoard.mockImplementationOnce(() => climbReport.promise);
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        await settleReports();
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();

        await act(async () => {
          climbReport.resolve(true);
        });
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(1));
      });

      it('waits for the clear report in flight before reporting a re-light', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        presence.currentClimb = litClimbOneEcho();
        const clearReport = deferredBoolean();
        presence.reportClearForBoard.mockImplementationOnce(() => clearReport.promise);
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(1));
        presence.currentClimb = null;
        act(() => {
          capturedBluetooth?.reassertWall();
        });
        await waitFor(() =>
          expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
            'p1r12',
            false,
            expect.anything(),
            expect.objectContaining({ sendSource: 'auto' }),
          ),
        );
        await settleReports();
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);

        await act(async () => {
          clearReport.resolve(true);
        });
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2));
      });

      // Fable re-review: a re-light report waiting on a clear can go stale.
      it('drops a re-light report that went stale while it waited on a clear', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        presence.currentClimb = litClimbOneEcho();
        const firstClearReport = deferredBoolean();
        presence.reportClearForBoard.mockImplementationOnce(() => firstClearReport.promise);
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(1));
        presence.currentClimb = null;
        act(() => {
          capturedBluetooth?.reassertWall();
        });
        await waitFor(() =>
          expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
            'p1r12',
            false,
            expect.anything(),
            expect.objectContaining({ sendSource: 'auto' }),
          ),
        );
        // The re-light report now waits on the first clear. A second Turn off all
        // lights lands within that round trip and reports its own clear at once.
        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(2));

        await act(async () => {
          firstClearReport.resolve(true);
        });
        await settleReports();
        // Sent now, the re-light would be numbered after the second clear.
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      it('does not let a report of the pre-clear wall settle after the clear', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        let acceptFirstReport: (accepted: boolean) => void = () => {};
        presence.reportClimbForBoard.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              acceptFirstReport = resolve;
            }),
        );
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.turnOffAllLights();
        });
        // The report sent before the clear is accepted only now. Recording it as
        // the wall's latest would make the re-light below look like a duplicate.
        await act(async () => {
          acceptFirstReport(true);
        });
        presence.currentClimb = null;
        act(() => {
          capturedBluetooth?.reassertWall();
        });

        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2));
      });
    });

    // #7047: the spill skip blanks the wall when it can't light the current
    // climb. Without a clear report, everyone watching the board kept the
    // previous climb "On the wall" over a dark board.
    describe('spill skip clear (#7047)', () => {
      function makeSpillItem(uuid: string): ClimbQueueItem {
        const item = makeQueueItem(uuid, `frames-${uuid}`);
        return { ...item, climb: { ...item.climb, boardType: 'tension', layoutId: 1 } };
      }

      function makeKilterItem(uuid: string): ClimbQueueItem {
        const item = makeQueueItem(uuid);
        return { ...item, climb: { ...item.climb, boardType: 'kilter', layoutId: 1 } };
      }

      function renderSpillProvider(reachableBoardKeys?: ReadonlySet<string>) {
        const providerElement = () =>
          createElement(BluetoothProvider, {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            reachableBoardKeys,
            children: createElement(BluetoothProbe),
          });
        const { rerender } = render(providerElement());
        return () => {
          act(() => {
            rerender(providerElement());
          });
        };
      }

      function blankWrites() {
        return bluetooth.state.sendFramesToBoard.mock.calls.filter(([frames]) => frames === '');
      }

      function taggedClearWrites() {
        return bluetooth.state.sendFramesToBoard.mock.calls.filter(
          ([, , , sendContext]) => (sendContext as { sendSource?: string } | undefined)?.sendSource === 'clear',
        );
      }

      async function lightClimbOneThenMoveTo(spill: ClimbQueueItem, rest: ClimbQueueItem[] = [], reachable?: string) {
        presence.enabled = true;
        presence.boardId = 99;
        const rerender = renderSpillProvider(reachable ? new Set([reachable]) : undefined);
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));
        queue.currentClimbQueueItem = spill;
        queue.items = [spill, ...rest];
        rerender();
        return rerender;
      }

      it('reports the clear in a party session, with an untagged write', async () => {
        await lightClimbOneThenMoveTo(makeSpillItem('spill'));

        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledExactlyOnceWith(99));
        expect(blankWrites()).toHaveLength(1);
        // Not a Clear Lights press: Board Lights Cleared must not count it.
        expect(taggedClearWrites()).toHaveLength(0);
        expect(bluetooth.state.sendFramesToBoard.mock.calls.some(([frames]) => frames === 'frames-spill')).toBe(false);
      });

      it('reports the clear when nothing compatible is left in a solo queue', async () => {
        queue.sessionId = null;
        await lightClimbOneThenMoveTo(makeSpillItem('spill'), []);

        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledExactlyOnceWith(99));
        expect(blankWrites()).toHaveLength(1);
        expect(taggedClearWrites()).toHaveLength(0);
      });

      // #7076: the climber is on their way to the board that draws it. The wall
      // keeps what it shows, so a board that doesn't answer leaves one lit wall,
      // not two dark ones.
      it('leaves the wall as it is for a climb on another board at this gym', async () => {
        queue.sessionId = null;
        await lightClimbOneThenMoveTo(makeSpillItem('spill'), [], 'tension:1');
        await settleReports();

        expect(presence.reportClearForBoard).not.toHaveBeenCalled();
        expect(blankWrites()).toHaveLength(0);
        expect(bluetooth.state.sendFramesToBoard.mock.calls.some(([frames]) => frames === 'frames-spill')).toBe(false);
      });

      it('reports no clear when a solo queue advances to a compatible climb', async () => {
        queue.sessionId = null;
        await lightClimbOneThenMoveTo(makeSpillItem('spill'), [makeKilterItem('next')]);
        await settleReports();

        expect(blankWrites()).toHaveLength(0);
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();
      });

      it('reports nothing when the blanking write fails', async () => {
        bluetooth.state.sendFramesToBoard.mockImplementation(async (frames: string) => frames !== '');
        await lightClimbOneThenMoveTo(makeSpillItem('spill'));
        await waitFor(() => expect(blankWrites()).toHaveLength(1));
        await settleReports();

        expect(presence.reportClearForBoard).not.toHaveBeenCalled();
      });

      it('lights and reports the previous climb again when the crew goes back to it', async () => {
        const previous = queue.currentClimbQueueItem;
        if (!previous) {
          throw new Error('Expected a current queue occurrence.');
        }
        presence.currentClimb = makePresenceClimb({
          climbUuid: 'climb-1',
          queueItemUuid: 'queue-climb-1',
          frames: 'p1r12',
          seq: 8,
        });
        const rerender = await lightClimbOneThenMoveTo(makeSpillItem('spill'));
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledTimes(1));
        // The feed now reads the wall as dark.
        presence.currentClimb = null;

        queue.currentClimbQueueItem = previous;
        queue.items = [previous];
        rerender();

        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2));
        expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
          99,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
        // The clear went out before the re-light, so the server numbers them in that order.
        const clearOrder = presence.reportClearForBoard.mock.invocationCallOrder[0];
        const relightOrder = presence.reportClimbForBoard.mock.invocationCallOrder[1];
        expect(clearOrder).toBeLessThan(relightOrder);
      });

      // Fable re-review: "Light this" and Undo report directly, so they must sit
      // behind the same set/clear fence as the auto-sender's reports.
      const historyClimb = () =>
        makePresenceClimb({ climbUuid: 'history-climb', queueItemUuid: 'queue-history-climb', frames: 'p2r12' });

      it('holds a "Light this" report until the spill clear parked before it has gone', async () => {
        // The first climb's report is still settling, so the clear waits behind it.
        const firstReport = deferredBoolean();
        presence.reportClimbForBoard.mockImplementationOnce(() => firstReport.promise);
        await lightClimbOneThenMoveTo(makeSpillItem('spill'));
        await waitFor(() => expect(blankWrites()).toHaveLength(1));
        await settleReports();
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();

        let relit: Promise<boolean> | undefined;
        act(() => {
          relit = capturedBluetooth?.relightPresenceClimb(historyClimb());
        });
        await settleReports();
        // Sent now, the relight would be numbered before the clear, and every
        // viewer would read "Not on the wall" over a lit wall.
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);

        await act(async () => {
          firstReport.resolve(true);
        });
        await expect(relit).resolves.toBe(true);
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
        expect(presence.reportClearForBoard.mock.invocationCallOrder[0]).toBeLessThan(
          presence.reportClimbForBoard.mock.invocationCallOrder[1],
        );
      });

      it('holds the spill clear until a "Light this" report in flight has settled', async () => {
        presence.enabled = true;
        presence.boardId = 99;
        const rerender = renderSpillProvider();
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));
        const relightReport = deferredBoolean();
        presence.reportClimbForBoard.mockImplementationOnce(() => relightReport.promise);
        let relit: Promise<boolean> | undefined;
        act(() => {
          relit = capturedBluetooth?.relightPresenceClimb(historyClimb());
        });
        await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2));

        const spill = makeSpillItem('spill');
        queue.currentClimbQueueItem = spill;
        queue.items = [spill];
        rerender();
        await waitFor(() => expect(blankWrites()).toHaveLength(1));
        await settleReports();
        expect(presence.reportClearForBoard).not.toHaveBeenCalled();

        await act(async () => {
          relightReport.resolve(true);
        });
        await waitFor(() => expect(presence.reportClearForBoard).toHaveBeenCalledExactlyOnceWith(99));
        // The spill clear bumped the wall-operation epoch, so the relight no longer owns the wall.
        await expect(relit).resolves.toBe(false);
      });
    });

    it('maps an unexpected hook end record to analytics and releases its snapshotted board', () => {
      renderProvider(createElement(BluetoothProbe));
      analytics.track.mockClear();
      queue.reportWallDisconnect.mockClear();
      presence.reportDisconnectForBoard.mockClear();

      bluetooth.options?.onConnectionEnded?.({
        reason: 'unexpected',
        disconnectTrigger: 'link_drop',
        connectionDurationSec: 151,
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        boardId: 99,
        inSession: true,
        disconnectInfo: {
          source: 'native-ios',
          iosErrorCode: 7,
          errorDomain: 'CBErrorDomain',
          description: 'The specified device has disconnected from us.',
        },
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalledOnce();
      expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(99);
      expect(analytics.track).toHaveBeenCalledWith('Bluetooth Disconnected', {
        reason: 'unexpected',
        disconnectTrigger: 'link_drop',
        connectionDurationSec: 151,
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,20',
        boardId: 99,
        inSession: true,
        disconnectSource: 'native-ios',
        disconnectReason: 'The specified device has disconnected from us.',
        disconnectContext: undefined,
        disconnectIosCode: 7,
        disconnectAndroidCode: undefined,
        disconnectBleCode: undefined,
        disconnectErrorDomain: 'CBErrorDomain',
        disconnectCategory: 'peer_terminated',
      });
    });

    it.each([
      [8, 'link_timeout'],
      [19, 'peer_terminated'],
      [133, 'unknown'],
    ] as const)('reports Android status %s to PostHog as %s', (androidErrorCode, category) => {
      renderProvider(createElement(BluetoothProbe));
      analytics.track.mockClear();
      bluetooth.options?.onConnectionEnded?.({
        reason: 'unexpected',
        disconnectTrigger: 'link_drop',
        connectionDurationSec: 30,
        boardName: 'moonboard',
        layoutId: 1,
        sizeId: 10,
        setIds: '1',
        inSession: false,
        disconnectInfo: {
          source: 'ble-plx',
          androidErrorCode,
          bleErrorCode: 201,
          description: 'Link dropped',
        },
      });
      expect(analytics.track).toHaveBeenCalledWith(
        'Bluetooth Disconnected',
        expect.objectContaining({
          disconnectSource: 'ble-plx',
          disconnectAndroidCode: androidErrorCode,
          disconnectBleCode: 201,
          disconnectCategory: category,
          disconnectReason: 'Link dropped',
          connectionDurationSec: 30,
        }),
      );
    });

    it('uses old-board attribution for a deliberate config switch and omits transport fields', () => {
      presence.boardId = 222;
      renderProvider(createElement(BluetoothProbe));
      analytics.track.mockClear();
      presence.reportDisconnectForBoard.mockClear();

      bluetooth.options?.onConnectionEnded?.({
        reason: 'user',
        disconnectTrigger: 'config_switch',
        connectionDurationSec: 12,
        boardName: 'tension',
        layoutId: 8,
        sizeId: 12,
        setIds: '3,4',
        boardId: 111,
        inSession: false,
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalledWith('session-1');
      expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(111);
      const disconnectProperties = analytics.track.mock.calls.find(
        ([event]) => event === 'Bluetooth Disconnected',
      )?.[1];
      expect(disconnectProperties).toEqual(
        expect.objectContaining({
          reason: 'user',
          disconnectTrigger: 'config_switch',
          boardName: 'tension',
          boardId: 111,
          connectionDurationSec: 12,
        }),
      );
      expect(disconnectProperties).not.toHaveProperty('disconnectCategory');
      expect(disconnectProperties).not.toHaveProperty('disconnectSource');
    });

    it('coalesces repeated user disconnects while the adapter teardown is pending', async () => {
      let resolveAdapterDisconnect: () => void = () => {};
      bluetooth.state.disconnect.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveAdapterDisconnect = resolve;
        }),
      );
      bluetooth.state.isConnected = true;
      renderProvider(createElement(BluetoothProbe));

      let firstDisconnect: Promise<void> | undefined;
      let secondDisconnect: Promise<void> | undefined;
      act(() => {
        firstDisconnect = capturedBluetooth?.disconnect();
        secondDisconnect = capturedBluetooth?.disconnect();
      });

      expect(bluetooth.state.disconnect).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveAdapterDisconnect();
        await Promise.all([firstDisconnect, secondDisconnect]);
      });
      expect(bluetooth.state.disconnect).toHaveBeenCalledTimes(1);
    });

    it('shows the Undo snackbar once after an armed control gain reports a wall change', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      queue.sessionId = null;
      bluetooth.state.isConnected = false;

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      capturedBluetooth?.armUndoWallChangeToast();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.showUndoWallChangeSnackbar).toHaveBeenCalledTimes(1);

      presence.currentClimb = makePresenceClimb({ climbUuid: 'reported-first', frames: 'p1r12', seq: 8 });
      queue.currentClimbQueueItem = makeQueueItem('climb-2', 'p2r12');
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });
      expect(presence.showUndoWallChangeSnackbar).toHaveBeenCalledTimes(1);
    });

    it('keeps the armed Undo snackbar for a retry after the first wall report is rejected', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      presence.reportClimbForBoard.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      queue.sessionId = null;
      bluetooth.state.isConnected = false;
      const firstItem = makeQueueItem('climb-1');
      queue.currentClimbQueueItem = firstItem;

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      capturedBluetooth?.armUndoWallChangeToast();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();

      queue.currentClimbQueueItem = { ...firstItem };
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });
      expect(presence.showUndoWallChangeSnackbar).toHaveBeenCalledTimes(1);
    });

    it('does not show the Undo snackbar after the control-gain arm expires', async () => {
      vi.useFakeTimers();
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      queue.sessionId = null;
      bluetooth.state.isConnected = false;

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      capturedBluetooth?.armUndoWallChangeToast();

      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      vi.useRealTimers();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    it('does not show the Undo snackbar when the armed report has no restorable frames', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb({ frames: null });
      queue.sessionId = null;
      bluetooth.state.isConnected = false;

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      capturedBluetooth?.armUndoWallChangeToast();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    it('does NOT report to the wall when no board is bound', async () => {
      presence.enabled = true;
      presence.boardId = null;

      renderProvider();

      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalled();
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    it('does NOT report to the wall when the flag is off', async () => {
      presence.enabled = false;
      presence.boardId = 99;

      renderProvider();

      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalled();
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
    });

    it('buffers the first wall-confirm while connect board resolution is pending, ignoring stale board ids', async () => {
      presence.enabled = true;
      presence.boardId = 88;
      bluetooth.state.isConnected = false;
      let resolveBoard: (value: { boardId: number }) => void = () => {};
      presence.resolveAndBindBoard.mockReturnValue(
        new Promise((resolve) => {
          resolveBoard = resolve;
        }),
      );

      const { rerender } = renderProvider();
      bluetooth.options?.onConnectSuccess?.('SERIAL-PENDING', makeConnectionHandle());

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          children: createElement('div', null),
        }),
      );

      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

      resolveBoard({ boardId: 123 });

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
          123,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
      });
    });

    it('ignores a generation-one resolve that lands during generation two, then accepts generation two', async () => {
      presence.enabled = true;
      presence.boardId = null;
      bluetooth.state.isConnected = false;
      let resolveGenerationOne: (value: { boardId: number }) => void = () => {};
      let resolveGenerationTwo: (value: { boardId: number }) => void = () => {};
      presence.resolveAndBindBoard
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveGenerationOne = resolve;
          }),
        )
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveGenerationTwo = resolve;
          }),
        );
      const setGenerationOneBoardId = vi.fn(() => false);
      const setGenerationTwoBoardId = vi.fn(() => true);
      const generationOne = makeConnectionHandle(1, '1,20', setGenerationOneBoardId);
      const generationTwo = makeConnectionHandle(2, '1,20', setGenerationTwoBoardId);

      const { rerender } = renderProvider();
      bluetooth.options?.onConnectSuccess?.('SERIAL-ONE', generationOne);
      bluetooth.options?.onConnectSuccess?.('SERIAL-TWO', generationTwo);

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
      });

      await act(async () => {
        resolveGenerationOne({ boardId: 111 });
      });
      expect(setGenerationOneBoardId).toHaveBeenCalledWith(111);
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

      await act(async () => {
        resolveGenerationTwo({ boardId: 222 });
      });
      expect(setGenerationTwoBoardId).toHaveBeenCalledWith(222);
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
          222,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
      });
    });

    it('attaches a shared pending same-wall resolve to generation two and releases its holder', async () => {
      presence.enabled = true;
      presence.boardId = null;
      bluetooth.state.isConnected = false;
      let resolveSharedBinding: (value: { boardId: number }) => void = () => {};
      const sharedBindingPromise = new Promise<{ boardId: number }>((resolve) => {
        resolveSharedBinding = resolve;
      });
      presence.resolveAndBindBoard.mockReturnValue(sharedBindingPromise);
      const setGenerationOneBoardId = vi.fn(() => false);
      let generationTwoBoardId: number | undefined;
      const setGenerationTwoBoardId = vi.fn((boardId: number) => {
        generationTwoBoardId = boardId;
        return true;
      });
      const generationOne = makeConnectionHandle(1, '1,20', setGenerationOneBoardId);
      const generationTwo = makeConnectionHandle(2, '1,20', setGenerationTwoBoardId);

      const { rerender } = renderProvider();
      bluetooth.options?.onConnectSuccess?.('SAME-SERIAL', generationOne);
      bluetooth.options?.onConnectSuccess?.('SAME-SERIAL', generationTwo);
      expect(presence.resolveAndBindBoard).toHaveBeenCalledTimes(2);

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

      await act(async () => {
        resolveSharedBinding({ boardId: 321 });
      });
      expect(setGenerationOneBoardId).toHaveBeenCalledWith(321);
      expect(setGenerationTwoBoardId).toHaveBeenCalledWith(321);
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
          321,
          { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
          40,
        );
      });

      presence.reportDisconnectForBoard.mockClear();
      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'unexpected',
          disconnectTrigger: 'link_drop',
          connectionDurationSec: 6,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          boardId: generationTwoBoardId,
          inSession: true,
        });
      });
      expect(generationTwoBoardId).toBe(321);
      expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(321);
    });

    it('preserves the armed Undo snackbar while a wall report waits for board resolution', async () => {
      presence.enabled = true;
      presence.boardId = null;
      presence.currentClimb = makePresenceClimb();
      bluetooth.state.isConnected = false;
      let resolveBoard: (value: { boardId: number }) => void = () => {};
      presence.resolveAndBindBoard.mockReturnValue(
        new Promise((resolve) => {
          resolveBoard = resolve;
        }),
      );

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      bluetooth.options?.onConnectSuccess?.('SERIAL-PENDING', makeConnectionHandle());
      capturedBluetooth?.armUndoWallChangeToast();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

      resolveBoard({ boardId: 123 });

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });
      expect(presence.showUndoWallChangeSnackbar).toHaveBeenCalledTimes(1);
    });

    it('drops an armed pending wall report when the board disconnects before resolution completes', async () => {
      presence.enabled = true;
      presence.boardId = null;
      presence.currentClimb = makePresenceClimb();
      bluetooth.state.isConnected = false;
      let resolveBoard: (value: { boardId: number }) => void = () => {};
      presence.resolveAndBindBoard.mockReturnValue(
        new Promise((resolve) => {
          resolveBoard = resolve;
        }),
      );

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      bluetooth.options?.onConnectSuccess?.('SERIAL-PENDING', makeConnectionHandle());
      capturedBluetooth?.armUndoWallChangeToast();

      bluetooth.state.isConnected = true;
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement(BluetoothProbe),
        }),
      );

      await waitFor(() => {
        expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
      });
      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

      await act(async () => {
        await capturedBluetooth?.disconnect();
      });

      await act(async () => {
        resolveBoard({ boardId: 123 });
      });

      expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    it('does not poison same-climb retries when a report is rejected', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.reportClimbForBoard.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const firstItem = makeQueueItem('climb-1');
      queue.currentClimbQueueItem = firstItem;
      const { rerender } = renderProvider();

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      queue.currentClimbQueueItem = { ...firstItem };
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          children: createElement('div', null),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });
      expect(presence.showUndoWallChangeSnackbar).not.toHaveBeenCalled();
    });

    it('re-reports the same uuid after an external wall change', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      const firstItem = makeQueueItem('climb-1');
      queue.currentClimbQueueItem = firstItem;
      const { rerender } = renderProvider();

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      presence.currentClimb = makePresenceClimb({
        climbUuid: 'other-phone-climb',
        frames: 'p9r9',
        seq: 2,
      });
      queue.currentClimbQueueItem = { ...firstItem };
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          children: createElement('div', null),
        }),
      );

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });
    });

    it.each([
      { scenario: 'ignore a different mirrored climb', targetQueued: false, angle: 0 },
      { scenario: 'use the target climb’s unique mirrored occurrence', targetQueued: true, angle: 45 },
    ])('Aurora undo and relight $scenario at the selected $angle degrees', async ({ targetQueued, angle }) => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      const imported = makePresenceClimb({
        source: 'aurora',
        climbUuid: 'aurora-climb',
        queueItemUuid: null,
        angle: null,
        grade: null,
        mirrored: null,
      });
      presence.currentClimb = imported;
      queue.currentClimbQueueItem = makeQueueItem('different-climb', 'p1r12', !targetQueued);
      if (targetQueued) {
        queue.items = [makeQueueItem(imported.climbUuid, 'previous-frames', true)];
      }
      renderProvider(createElement(BluetoothProbe), angle);
      await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));
      for (const sendSource of ['undo', 'wall-relight'] as const) {
        await act(async () => {
          const success =
            sendSource === 'undo'
              ? await capturedBluetooth?.undoWallChange()
              : await capturedBluetooth?.relightPresenceClimb(imported);
          expect(success).toBe(true);
        });
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
          imported.frames,
          targetQueued,
          undefined,
          expect.objectContaining({ sendSource }),
        );
        expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
          99,
          expect.objectContaining({
            climb: expect.objectContaining({ uuid: imported.climbUuid, angle, mirrored: targetQueued }),
          }),
          angle,
        );
      }
      expect(imported).toMatchObject({ angle: null, grade: null, mirrored: null });
    });

    it('relights an older presence record using its unique queued occurrence', async () => {
      queue.sessionId = null;
      // An older presence record has no direction, but this queued occurrence does.
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
        bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);

      queue.items = [makeQueueItem('relit-climb', 'relit-frames', true)];
      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        await capturedBluetooth?.relightPresenceClimb(
          makePresenceClimb({ climbUuid: 'relit-climb', frames: 'relit-frames' }),
        );
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'relit-frames',
        true,
        undefined,
        expect.objectContaining({ sendSource: 'wall-relight' }),
      );
    });

    it.each([null, 'session-1'])(
      'relights recorded original orientation despite a mirrored current occurrence in session %s',
      async (sessionId) => {
        queue.sessionId = sessionId;
        queue.currentClimbQueueItem = makeQueueItem('relit-climb', 'relit-frames', true);
        presence.enabled = true;
        presence.boardId = 99;
        renderProvider(createElement(BluetoothProbe));
        await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

        await act(async () => {
          await capturedBluetooth?.relightPresenceClimb(
            makePresenceClimb({ climbUuid: 'relit-climb', frames: 'relit-frames', mirrored: false }),
          );
        });

        expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
          'relit-frames',
          false,
          undefined,
          expect.objectContaining({ sendSource: 'wall-relight' }),
        );
        expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
          99,
          expect.objectContaining({ climb: expect.objectContaining({ mirrored: false }) }),
          35,
        );
      },
    );

    it('prefers the current copy when an older presence record matches one queue occurrence', async () => {
      queue.sessionId = null;
      queue.currentClimbQueueItem = makeQueueItem('relit-climb', 'relit-frames', true);
      queue.items = [makeQueueItem('relit-climb', 'relit-frames', false)];
      presence.enabled = true;
      presence.boardId = 99;
      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

      await act(async () => {
        await capturedBluetooth?.relightPresenceClimb(
          makePresenceClimb({ climbUuid: 'relit-climb', frames: 'relit-frames' }),
        );
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'relit-frames',
        true,
        undefined,
        expect.objectContaining({ sendSource: 'wall-relight' }),
      );
    });

    it('does not infer a missing presence orientation from different occurrences of the same climb', async () => {
      queue.sessionId = null;
      const mirroredOccurrence = makeQueueItem('relit-climb', 'relit-frames', true);
      queue.currentClimbQueueItem = mirroredOccurrence;
      queue.items = [
        mirroredOccurrence,
        { ...makeQueueItem('relit-climb', 'relit-frames', false), uuid: 'queue-relit-climb-repeat' },
      ];
      presence.enabled = true;
      presence.boardId = 99;
      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1));

      await act(async () => {
        await capturedBluetooth?.relightPresenceClimb(
          makePresenceClimb({ climbUuid: 'relit-climb', frames: 'relit-frames' }),
        );
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'relit-frames',
        false,
        undefined,
        expect.objectContaining({ sendSource: 'wall-relight' }),
      );
    });

    it('leaves the undone wall alone when the current climb is still flipped', async () => {
      queue.sessionId = null;
      // Undo relights the PREVIOUS climb; the current one is still flipped. The
      // flip must stay recorded — dropping it makes the next drain compute an
      // un-mirrored current climb, whose signature no longer matches what was
      // written, so it writes over the wall and undoes the undo.
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
        bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      });

      setCurrentOrientation(true);
      rerenderProvider(rerender);
      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(2);
      });

      await act(async () => {
        await capturedBluetooth?.undoWallChange();
      });
      const sendsAfterUndo = bluetooth.state.sendFramesToBoard.mock.calls.length;

      // Anything that re-drains the same climb must not write over the undo.
      queue.currentClimbQueueItem = makeQueueItem('climb-1', 'p1r12', true);
      act(() => {
        rerender(
          createElement(BluetoothProvider, {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            children: createElement(BluetoothProbe),
          }),
        );
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(sendsAfterUndo);
    });

    it('undo resends the captured wall climb over BLE before re-reporting it', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();

      renderProvider(createElement(BluetoothProbe));

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      const undoResult = await capturedBluetooth?.undoWallChange();

      expect(undoResult).toBe(true);
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenNthCalledWith(
        2,
        'previous-frames',
        false,
        undefined,
        expect.objectContaining({ sendSource: 'undo' }),
      );
      expect(presence.reportClimbForBoard).toHaveBeenNthCalledWith(
        2,
        99,
        {
          uuid: 'queue-previous-climb',
          climb: {
            uuid: 'previous-climb',
            setter_username: 'setter',
            name: 'Previous climb',
            frames: 'previous-frames',
            angle: 35,
            ascensionist_count: 0,
            difficulty: 'V4',
            quality_average: '',
            stars: 0,
            difficulty_error: '',
            mirrored: false,
          },
        },
        35,
      );
    });

    // #5238: board presence carries the orientation, so a flip reaches peers and
    // undo / relight restore the wall the way it was actually lit.
    it('re-reports the lit climb when the drawer flips it, carrying the orientation written to the wall', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
        bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      setCurrentOrientation(true);
      rerenderProvider(rerender);

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });
      expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
        99,
        { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: true } },
        40,
      );
    });

    it('undo relights the previous climb in the orientation the feed recorded', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      // Another climber lit this mirrored; no matching occurrence exists locally.
      presence.currentClimb = makePresenceClimb({ mirrored: true });

      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      const undoResult = await capturedBluetooth?.undoWallChange();

      expect(undoResult).toBe(true);
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenNthCalledWith(
        2,
        'previous-frames',
        true,
        undefined,
        expect.objectContaining({ sendSource: 'undo' }),
      );
      expect(presence.reportClimbForBoard).toHaveBeenNthCalledWith(
        2,
        99,
        expect.objectContaining({
          uuid: 'queue-previous-climb',
          climb: expect.objectContaining({ uuid: 'previous-climb', mirrored: true }),
        }),
        35,
      );
    });

    it('undo falls back to a unique queued occurrence when its recorded orientation is missing', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      // No `mirrored` on the feed climb: an older build reported it.
      presence.currentClimb = makePresenceClimb();

      queue.items = [makeQueueItem('previous-climb', 'previous-frames', true)];
      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      const undoResult = await capturedBluetooth?.undoWallChange();

      expect(undoResult).toBe(true);
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'previous-frames',
        true,
        undefined,
        expect.objectContaining({ sendSource: 'undo' }),
      );
    });

    it('undo keeps recorded original orientation when its climb is now mirrored in the queue', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb({ mirrored: false });
      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1));

      // The live snapshot may advance before React renders that queue change.
      queue.currentClimbQueueItem = makeQueueItem('previous-climb', 'previous-frames', true);
      const undoResult = await capturedBluetooth?.undoWallChange();

      expect(undoResult).toBe(true);
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'previous-frames',
        false,
        undefined,
        expect.objectContaining({ sendSource: 'undo' }),
      );
    });

    it('relights a feed climb mirrored when it was lit mirrored and this phone holds no flip for it', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();

      renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      });

      await act(async () => {
        await capturedBluetooth?.relightPresenceClimb(
          makePresenceClimb({ climbUuid: 'relit-climb', frames: 'relit-frames', mirrored: true }),
        );
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'relit-frames',
        true,
        undefined,
        expect.objectContaining({ sendSource: 'wall-relight' }),
      );
      expect(presence.reportClimbForBoard).toHaveBeenLastCalledWith(
        99,
        expect.objectContaining({ climb: expect.objectContaining({ uuid: 'relit-climb', mirrored: true }) }),
        35,
      );
    });

    it('keeps the replaced climb as the undo target when you only flip your own climb', async () => {
      queue.sessionId = null;
      presence.enabled = true;
      presence.boardId = 99;
      presence.currentClimb = makePresenceClimb();
      bluetooth.sendFramesToBoardForOptions = () => async (frames, mirrored, signal, sendContext) =>
        bluetooth.state.sendFramesToBoard(frames, mirrored, signal, sendContext);

      const { rerender } = renderProvider(createElement(BluetoothProbe));
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      // The feed echoes this phone's report back as the climb on the wall.
      presence.currentClimb = makePresenceClimb({
        climbUuid: 'climb-1',
        queueItemUuid: 'queue-climb-1',
        name: 'Climb climb-1',
        frames: 'p1r12',
        angle: 40,
        mirrored: false,
        seq: 8,
      });
      act(() => {
        rerender(
          createElement(BluetoothProvider, {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            children: createElement(BluetoothProbe),
          }),
        );
      });

      setCurrentOrientation(true);
      rerenderProvider(rerender);
      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
      });

      await act(async () => {
        await capturedBluetooth?.undoWallChange();
      });

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenLastCalledWith(
        'previous-frames',
        false,
        undefined,
        expect.objectContaining({ sendSource: 'undo' }),
      );
    });

    it('does not include raw serial values in board-presence analytics', async () => {
      presence.enabled = true;
      presence.boardId = 99;
      presence.resolveAndBindBoard.mockResolvedValueOnce({ boardId: 99 });
      renderProvider();

      bluetooth.options?.onConnectSuccess?.('SERIAL-SECRET-123', makeConnectionHandle());

      await waitFor(() => {
        expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
      });

      const allTrackedValues = analytics.track.mock.calls.flatMap(([, properties]) => Object.values(properties ?? {}));
      expect(allTrackedValues).not.toContain('SERIAL-SECRET-123');
    });
  });

  it('flushes late evidence from the live picker cache without a scan-triggered rerender', async () => {
    const collector = new BleEvidenceCollector('connection_picker', 'android', 'real-radio-scan');
    const cachedDevices = new Map<string, DiscoveredDevice>();
    upsertDiscoveredDevice(cachedDevices, {
      deviceId: 'device-1',
      name: 'Kilter Board',
      rssi: -40,
      evidence: collector.observe({ deviceId: 'device-1', localName: 'Kilter Board' }),
    });
    const liveDevices = [...cachedDevices.values()];
    bluetooth.state.pickerState = {
      devices: liveDevices,
      isScanning: true,
      handleSelect: vi.fn(),
      handleCancel: vi.fn(),
      sessionId: 53,
      showAllBoards: false,
      mode: 'list',
      presented: true,
      closing: false,
      handleDisplaced: vi.fn(),
      handleClosed: vi.fn(),
    };
    const { rerender } = renderProvider();
    await act(async () => {});
    expect(analytics.track.mock.calls.filter(([event]) => event === 'BLE Picker Devices Resolved')).toHaveLength(0);
    // The same signal bucket produces no state push. The existing row changes
    // in place, just as it does in both real connection adapters.
    expect(
      upsertDiscoveredDevice(cachedDevices, {
        deviceId: 'device-1',
        name: 'Kilter Board',
        rssi: -40,
        evidence: collector.observe({ deviceId: 'device-1', manufacturerData: '00001234' }),
      }),
    ).toBe(false);
    bluetooth.state.pickerState = null;
    rerenderProvider(rerender);
    const summaries = analytics.track.mock.calls.filter(([event]) => event === 'BLE Picker Devices Resolved');
    expect(summaries).toHaveLength(1);
    const summary = summaries[0][1];
    const evidence = JSON.parse(summary.bleEvidence);
    expect(evidence.scan.complete).toBe(false);
    expect(evidence.scan.devices).toEqual([expect.objectContaining({ manufacturerData: '00001234' })]);
    expect(summary.blePickerSessionId).toBe(53);
    expect(summary).not.toHaveProperty('bleScanId');
  });

  it.each(['supported', 'unsupported'] as const)(
    'filters unselected UART evidence and carries live picker capability: %s',
    async (capability) => {
      const collector = new BleEvidenceCollector('native_ios_picker', 'ios');
      const board = collector.observe({ deviceId: 'board', localName: 'MoonBoard' });
      const sensor = collector.observe({
        deviceId: 'sensor',
        serviceUuids: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
        manufacturerData: 'deadbeef',
      });
      bluetooth.state.pickerState = {
        devices: [
          { deviceId: 'board', name: 'MoonBoard', rssi: -40, evidence: board },
          { deviceId: 'sensor', name: 'Sensor', rssi: -40, evidence: sensor },
        ],
        getEvidenceContext: () => ({ capability }),
        isScanning: true,
        handleSelect: vi.fn(),
        handleCancel: vi.fn(),
        sessionId: 54,
        showAllBoards: false,
        mode: 'list',
        presented: true,
        closing: false,
        handleDisplaced: vi.fn(),
        handleClosed: vi.fn(),
      };
      const { rerender } = renderProvider();
      await act(async () => {});
      bluetooth.state.pickerState = null;
      rerenderProvider(rerender);
      const summaries = analytics.track.mock.calls.filter(([event]) => event === 'BLE Picker Devices Resolved');
      expect(summaries).toHaveLength(1);
      const evidence = JSON.parse(summaries[0][1].bleEvidence);
      expect(evidence.scan.capability).toBe(capability);
      expect(evidence.scan.devices.map((device: { deviceId: string }) => device.deviceId)).toEqual(['board']);
      expect(summaries[0][1].bleEvidence).not.toContain('deadbeef');
    },
  );

  it('forwards picker selection after refreshing a matching recorded config', async () => {
    const handleSelect = vi.fn();
    bluetooth.state.pickerState = {
      devices: [{ deviceId: 'device-1', name: 'Kilter Board#SN-1@3', rssi: -40 }],
      isScanning: false,
      handleSelect,
      handleCancel: vi.fn(),
      sessionId: 1,
      showAllBoards: false,
      mode: 'list',
      presented: true,
      closing: false,
      handleDisplaced: vi.fn(),
      handleClosed: vi.fn(),
    };
    resolvedBoards.value = new Map([['SN-1', { kind: 'recorded', config: makeSerialConfig({ setIds: '20,1' }) }]]);

    renderProvider();
    await act(async () => pickerSheet.props?.onSelect('device-1'));

    expect(handleSelect).toHaveBeenCalledWith('device-1');
    expect(alert.alert).not.toHaveBeenCalled();
  });

  it('asks before forwarding picker selection when the resolved board config mismatches', async () => {
    const handleSelect = vi.fn();
    bluetooth.state.pickerState = {
      devices: [{ deviceId: 'device-2', name: 'Tension Board#SN-2@2', rssi: -50 }],
      isScanning: false,
      handleSelect,
      handleCancel: vi.fn(),
      sessionId: 1,
      showAllBoards: false,
      mode: 'list',
      presented: true,
      closing: false,
      handleDisplaced: vi.fn(),
      handleClosed: vi.fn(),
    };
    resolvedBoards.value = new Map([
      ['SN-2', { kind: 'recorded', config: makeSerialConfig({ serialNumber: 'SN-2', boardName: 'tension' }) }],
    ]);

    renderProvider();
    await act(async () => pickerSheet.props?.onSelect('device-2'));

    expect(handleSelect).not.toHaveBeenCalled();
    expect(alert.alert).toHaveBeenCalledOnce();

    const buttons = alert.alert.mock.calls[0]?.[2] as Array<{ onPress?: () => void }> | undefined;
    buttons?.[1]?.onPress?.();
    expect(handleSelect).toHaveBeenCalledWith('device-2');
  });

  describe('wall disconnect on BLE drop', () => {
    it('reports wall disconnect to the session on an explicit user disconnect', async () => {
      renderProvider(createElement(BluetoothProbe));

      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalled();
      });
      queue.reportWallDisconnect.mockClear();
      bluetooth.state.disconnect.mockImplementation(async () => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'user',
          disconnectTrigger: 'explicit_user',
          connectionDurationSec: 4,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: true,
        });
      });

      await act(async () => {
        await capturedBluetooth?.disconnect();
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalled();
    });

    // Board plan item 8: the drive's watcher says only a drop this phone didn't make.
    it.each([
      ['an unexpected drop', 'unexpected', 'link_drop', undefined, false],
      [
        'the board closing the link',
        'unexpected',
        'link_drop',
        { source: 'native-ios', iosErrorCode: 7, errorDomain: 'CBErrorDomain' },
        false,
      ],
      [
        'switching Bluetooth off',
        'unexpected',
        'link_drop',
        { source: 'native-ios', context: 'bluetooth_unavailable', description: 'central state 4' },
        true,
      ],
      [
        'the Bluetooth stack restarting',
        'unexpected',
        'link_drop',
        { source: 'native-ios', context: 'bluetooth_unavailable', description: 'central state 1' },
        false,
      ],
      ['a hang-up', 'user', 'explicit_user', undefined, true],
      ['a board switch', 'user', 'config_switch', undefined, true],
      ['freeing the board as a drive ends', 'user', 'driving_ended', undefined, true],
    ] as const)('notes %s as the link’s end', (_case, reason, disconnectTrigger, disconnectInfo, deliberate) => {
      resetLinkEndForTests();
      renderProvider();
      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason,
          disconnectTrigger,
          connectionDurationSec: 4,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: true,
          ...(disconnectInfo ? { disconnectInfo } : {}),
        });
      });
      expect(takeLinkEnd()).toMatchObject({ deliberate, takenByPeer: false });
    });

    it('reports wall disconnect to the session on an unexpected BLE drop', async () => {
      renderProvider();

      await waitFor(() => {
        expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalled();
      });
      queue.reportWallDisconnect.mockClear();

      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'unexpected',
          disconnectTrigger: 'link_drop',
          connectionDurationSec: 4,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: true,
          disconnectInfo: { source: 'ble-plx' },
        });
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalled();
    });

    it('clears the current session when the BLE connection opened solo and joined later', () => {
      queue.sessionId = null;
      const { rerender } = renderProvider();
      queue.sessionId = 'session-B';
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
      queue.reportWallDisconnect.mockClear();

      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'unexpected',
          disconnectTrigger: 'link_drop',
          connectionDurationSec: 8,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: false,
        });
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalledWith('session-B');
    });

    it('clears session B rather than stale session A after the active session changes', () => {
      queue.sessionId = 'session-A';
      const { rerender } = renderProvider();
      queue.sessionId = 'session-B';
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          children: createElement('div', null),
        }),
      );
      queue.reportWallDisconnect.mockClear();

      act(() => {
        bluetooth.options?.onConnectionEnded?.({
          reason: 'user',
          disconnectTrigger: 'explicit_user',
          connectionDurationSec: 8,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          inSession: true,
        });
      });

      expect(queue.reportWallDisconnect).toHaveBeenCalledOnce();
      expect(queue.reportWallDisconnect).toHaveBeenCalledWith('session-B');
      expect(queue.reportWallDisconnect).not.toHaveBeenCalledWith('session-A');
    });
  });
});
