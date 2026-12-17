// @vitest-environment jsdom
//
// A wall with no LED light kit. The provider gains a second commit backend —
// "settle, then report" instead of "write bytes, then report" — behind the same
// seam the BLE path uses, so everything downstream (the latest-wins drain loop,
// the confirm fan-out, the re-take dedup, the undo target) is reused verbatim.
//
// The invariants pinned here are the ones a wrong answer breaks quietly:
//   * a physical link always wins, even when both flags are momentarily true;
//   * a fast swipe coalesces, so the gym kiosk's history isn't polluted;
//   * a peer taking the server's holder slot ends this device's hold, because a
//     virtual hold has no radio enforcing exclusivity.
import { act, render, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { BoardPresenceClimb } from '@boardsesh/shared-schema';
import type { ResolvedBoardEntry } from '../../lib/ble/resolve-serials';
import type { BleConnectionEnded, BleConnectionHandle, PickerState } from '../../lib/ble/use-board-bluetooth';
import { setHoldColorOverridesPreference } from '../../lib/hold-color-overrides';
import { useBlePickerHost } from '../ble-picker-host';
import { SHEET_SETTLE_MS } from '../sheet-presentation-provider';

type BluetoothHookOptions = {
  onConnectSuccess?: (serial: string | null, connection: BleConnectionHandle) => void;
  onConnectionEnded?: (connection: BleConnectionEnded) => void;
  holdsData?: unknown;
};

type SendFramesToBoard = (
  frames: string,
  mirrored?: boolean,
  signal?: AbortSignal,
  sendContext?: unknown,
) => Promise<boolean | undefined>;

const wallConfirm = vi.hoisted(() => ({ emitWallConfirm: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const haptics = vi.hoisted(() => ({ hapticLight: vi.fn(), hapticSuccess: vi.fn(), hapticError: vi.fn() }));
const lan = vi.hoisted(() => ({
  send: vi.fn<(...arguments_: unknown[]) => Promise<boolean | null>>(async () => null),
  release: vi.fn(),
  invalidate: null as ((retry?: boolean) => void) | null,
}));
vi.mock('../../lib/spray/use-spray-led-route-sender', () => ({
  useSprayLedRouteSender: ({ onInvalidated }: { onInvalidated: (retry?: boolean) => void }) => {
    lan.invalidate = onInvalidated;
    return lan;
  },
}));

const queue = vi.hoisted(() => ({
  currentClimbQueueItem: null as ClimbQueueItem | null,
  items: [] as ClimbQueueItem[],
  sessionId: 'session-1' as string | null,
  participantId: 'participant-self' as string | null,
  lastConnectedBoardSerial: null as string | null,
  confirmClimbOnWall: vi.fn(async () => {}),
  reportWallDisconnect: vi.fn(async () => {}),
  setSessionBoardSerial: vi.fn(async () => {}),
}));

const bluetooth = vi.hoisted(() => {
  const mock = {
    options: undefined as BluetoothHookOptions | undefined,
    state: {
      isConnected: false,
      loading: false,
      connect: vi.fn(async () => true),
      disconnect: vi.fn(async () => {}),
      sendFramesToBoard: vi.fn<SendFramesToBoard>(async () => true),
      consumeBackgroundAdoptSendGate: vi.fn(() => false),
      pickerState: null as PickerState | null,
      reconnectSerialForCurrentBoard: null,
      connectInitialSendRef: { current: null as { frames: string; mirrored: boolean; colorSignature: string } | null },
    },
    useBoardBluetooth: vi.fn((options: BluetoothHookOptions) => {
      mock.options = options;
      return mock.state;
    }),
  };
  return mock;
});

const presence = vi.hoisted(() => ({
  enabled: true,
  boardId: 42 as number | null,
  currentClimb: null as BoardPresenceClimb | null,
  holder: null as { userId?: string | null; displayName?: string | null } | null,
  lastConnectionSeq: 0,
  lastHolderChangeSeq: null as number | null,
  resolveAndBindBoard: vi.fn(async () => null),
  resolveAndBindBoardByConfig: vi.fn(async () => null),
  resolveAndBindBoardByUuid: vi.fn(async () => null),
  restampBoardMembershipByUuid: vi.fn(async () => true),
  reportClimbForBoard: vi.fn(
    async (_boardId: number, _climb: { climb: { uuid: string } }, _angle: number | null) => true,
  ),
  reportDisconnectForBoard: vi.fn(async () => true),
  showUndoWallChangeSnackbar: vi.fn(),
}));

const viewer = vi.hoisted(() => ({ profile: { id: 'me' } as { id: string } | null }));

// Every GraphQL operation the provider could possibly issue funnels through this
// one client, so counting its calls is a behavioural proof that taking the wall
// writes nothing to the server — unlike a source-text tripwire, a refactor
// cannot quietly defeat it.
const graphql = vi.hoisted(() => ({ request: vi.fn(async () => ({ board: null })) }));

const resolvedBoards = vi.hoisted(() => ({ value: new Map<string, ResolvedBoardEntry>() }));

vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  Platform: { OS: 'ios', Version: 0 },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
}));

vi.mock('@tanstack/react-query', () => ({
  // The provider reads the viewer's id off the shared ['profile'] cache entry.
  // Scoped to that key on purpose: answering EVERY useQuery with a profile would
  // hand a future query the wrong shape and pass anyway.
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => {
    if (queryKey[0] !== 'profile') {
      throw new Error(`Unmocked useQuery in this suite: ${JSON.stringify(queryKey)}`);
    }
    return { data: viewer.profile };
  },
}));

vi.mock('../../settings', () => ({
  useSetting: () => [30, vi.fn()],
}));

vi.mock('@boardsesh/play-view', () => ({ emitWallConfirm: wallConfirm.emitWallConfirm }));

vi.mock('@boardsesh/board-presence-react', () => ({
  useBoardPresenceCurrent: () => ({
    currentClimb: presence.currentClimb,
    previousClimb: null,
    undoTarget: null,
    holder: presence.holder,
    lastConnectionSeq: presence.lastConnectionSeq,
    lastHolderChangeSeq: presence.lastHolderChangeSeq ?? presence.lastConnectionSeq,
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
    restampBoardMembershipByUuid: presence.restampBoardMembershipByUuid,
    reportClimbForBoard: presence.reportClimbForBoard,
    reportDisconnectForBoard: presence.reportDisconnectForBoard,
  }),
}));

vi.mock('../queue-snackbar-provider', () => ({
  useQueueSnackbar: () => ({ showUndoWallChangeSnackbar: presence.showUndoWallChangeSnackbar }),
}));

vi.mock('../../lib/climb-to-queue-item', () => ({
  toClimbInput: (climb: { uuid: string }) => ({ uuid: climb.uuid }),
}));

vi.mock('../../lib/ble/use-board-bluetooth', () => ({ useBoardBluetooth: bluetooth.useBoardBluetooth }));
vi.mock('../../lib/ble/resolve-serials', () => ({ useResolvedBleDeviceBoards: () => resolvedBoards.value }));
vi.mock('../../lib/ble/bluetooth-status-store', () => ({ registerBluetoothConnection: vi.fn(() => vi.fn()) }));
vi.mock('../../lib/haptics', () => haptics);
vi.mock('../../lib/analytics', () => ({ track: analytics.track, capture: analytics.track }));
vi.mock('../../lib/graphql/use-active-board', () => ({ useSetActiveBoard: () => vi.fn(async () => {}) }));
vi.mock('../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: graphql.request }),
}));

vi.mock('../../components/ble/DevicePickerSheet', () => ({
  DevicePickerSheet: () => createElement('div', { 'data-testid': 'device-picker' }),
}));

vi.mock('../queue-provider', () => ({
  useQueue: () => ({ state: { currentClimbQueueItem: queue.currentClimbQueueItem, queue: queue.items } }),
  useQueueActions: () => ({
    setCurrentClimb: vi.fn(),
    getQueueSnapshot: () => ({
      sessionId: queue.sessionId,
      currentClimbQueueItem: queue.currentClimbQueueItem,
      queue: queue.items,
      playlistSuggestionSource: null,
    }),
  }),
  useQueueSessionControls: () => ({
    sessionId: queue.sessionId,
    participantId: queue.participantId,
    lastConnectedBoardSerial: queue.lastConnectedBoardSerial,
    confirmClimbOnWall: queue.confirmClimbOnWall,
    reportWallDisconnect: queue.reportWallDisconnect,
    setSessionBoardSerial: queue.setSessionBoardSerial,
  }),
}));

vi.mock('../toast-provider', () => ({ useToast: () => ({ showToast: toast.showToast }) }));

vi.mock('../../lib/board-details', () => ({
  getBoardRenderData: vi.fn(() => ({ holdsData: [{ id: 100, mirroredHoldId: 200, cx: 0, cy: 0, r: 1 }] })),
}));

import { BluetoothProvider, useBluetoothContext } from '../bluetooth-provider';
import { clearRelayReceipt, noteRelayReceipt } from '../../lib/relay-receipt';
import { resetLinkEndForTests, takeLinkEnd } from '../../lib/ble/link-end-store';

// Must match VIRTUAL_WALL_SETTLE_MS in the provider.
const SETTLE_MS = 600;

function makeQueueItem(uuid: string, frames = `p1r12-${uuid}`): ClimbQueueItem {
  return {
    uuid: `queue-${uuid}`,
    climb: {
      uuid,
      name: `Climb ${uuid}`,
      frames,
      mirrored: false,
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

let capturedBluetooth: ReturnType<typeof useBluetoothContext> | null = null;
let capturedPickerHost: ReturnType<typeof useBlePickerHost> | null = null;

function BluetoothProbe() {
  capturedBluetooth = useBluetoothContext();
  capturedPickerHost = useBlePickerHost();
  return null;
}

function providerElement({
  hasLeds = false,
  litByWallDevice,
  boardUuid = 'board-uuid-1',
  showProbe = true,
}: { hasLeds?: boolean; litByWallDevice?: boolean; boardUuid?: string; showProbe?: boolean } = {}) {
  return createElement(BluetoothProvider, {
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    boardUuid,
    hasLeds,
    litByWallDevice,
    children: showProbe ? (createElement(BluetoothProbe, null) as ReactNode) : null,
  });
}

function renderProvider(options?: Parameters<typeof providerElement>[0]) {
  return render(providerElement(options));
}

beforeEach(() => {
  lan.send.mockReset();
  lan.send.mockResolvedValue(null);
  lan.release.mockClear();
  queue.items = [];
  presence.lastConnectionSeq = 0;
  presence.lastHolderChangeSeq = null;
  presence.currentClimb = null;
  bluetooth.state.pickerState = null;
  capturedPickerHost = null;
});

async function takeTheWall() {
  await act(async () => {
    capturedBluetooth?.takeVirtualWall();
  });
}

/** Let the settle window elapse and the drain loop's continuation run. */
async function settle(times = 1) {
  for (let pass = 0; pass < times; pass += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS + 50);
    });
  }
}

describe('BluetoothProvider — taking a wall with no LED light kit', () => {
  beforeEach(async () => {
    await setHoldColorOverridesPreference({});
    vi.useFakeTimers();
    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    queue.sessionId = 'session-1';
    queue.confirmClimbOnWall.mockClear();
    queue.reportWallDisconnect.mockClear();
    wallConfirm.emitWallConfirm.mockClear();
    analytics.track.mockClear();
    toast.showToast.mockClear();
    haptics.hapticLight.mockClear();
    haptics.hapticSuccess.mockClear();
    bluetooth.state.isConnected = false;
    bluetooth.state.loading = false;
    bluetooth.state.sendFramesToBoard.mockReset();
    bluetooth.state.sendFramesToBoard.mockResolvedValue(true);
    bluetooth.state.connectInitialSendRef.current = null;
    presence.enabled = true;
    presence.boardId = 42;
    presence.currentClimb = null;
    presence.holder = null;
    presence.reportClimbForBoard.mockClear();
    presence.reportClimbForBoard.mockResolvedValue(true);
    presence.reportDisconnectForBoard.mockClear();
    presence.restampBoardMembershipByUuid.mockClear();
    presence.restampBoardMembershipByUuid.mockResolvedValue(true);
    graphql.request.mockClear();
    viewer.profile = { id: 'me' };
    capturedBluetooth = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('remembers local ownership for controls mounted only after the BLE drop', () => {
    presence.holder = { userId: 'me' };
    bluetooth.state.isConnected = true;
    const view = renderProvider({ hasLeds: true, showProbe: false });
    expect(capturedBluetooth).toBeNull();

    bluetooth.state.isConnected = false;
    view.rerender(providerElement({ hasLeds: true, showProbe: false }));
    view.rerender(providerElement({ hasLeds: true }));

    expect(capturedBluetooth?.isConnected).toBe(false);
    expect(capturedBluetooth?.lastLocalHolderUserId).toBe('me');
  });

  it.each(['board', 'session'] as const)('forgets a disconnected self-hold immediately on %s change', (scope) => {
    presence.holder = { userId: 'me' };
    bluetooth.state.isConnected = true;
    const view = renderProvider({ hasLeds: true });
    bluetooth.state.isConnected = false;
    view.rerender(providerElement({ hasLeds: true }));
    expect(capturedBluetooth?.lastLocalHolderUserId).toBe('me');

    if (scope === 'board') {
      presence.boardId = 99;
    } else {
      queue.sessionId = 'session-2';
    }
    view.rerender(providerElement({ hasLeds: true }));

    expect(capturedBluetooth?.lastLocalHolderUserId).toBeNull();
  });

  it.each(['board', 'session'] as const)('records an unchanged connected holder in the new %s scope', (scope) => {
    presence.holder = { userId: 'me' };
    bluetooth.state.isConnected = true;
    const view = renderProvider({ hasLeds: true });
    if (scope === 'board') {
      presence.boardId = 99;
    } else {
      queue.sessionId = 'session-2';
    }
    view.rerender(providerElement({ hasLeds: true }));
    bluetooth.state.isConnected = false;
    view.rerender(providerElement({ hasLeds: true }));

    expect(capturedBluetooth?.lastLocalHolderUserId).toBe('me');
  });

  it('reports the current climb with no Bluetooth write at all', async () => {
    renderProvider();
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();

    await takeTheWall();
    await settle();

    // The whole confirm fan-out fires — the same three things a BLE write does.
    expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    expect(queue.confirmClimbOnWall).toHaveBeenCalledWith('climb-1');
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).toHaveBeenCalledWith(
      42,
      { uuid: 'queue-climb-1', climb: { uuid: 'climb-1', mirrored: false } },
      40,
    );
    // Zero bytes: nothing reached the radio.
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
  });

  it('waits for the configured LAN write before confirming the route', async () => {
    let complete!: (written: boolean) => void;
    lan.send.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    renderProvider();
    await takeTheWall();
    await settle();
    expect(lan.send).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
    await act(async () => complete(true));
    await settle();
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    expect(wallConfirm.emitWallConfirm).toHaveBeenCalledWith('climb-1', 'self');
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
  });

  it('never falls back to a virtual confirmation after a failed LAN write', async () => {
    lan.send.mockResolvedValue(false);
    renderProvider();
    await takeTheWall();
    await settle();
    expect(lan.send).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
    expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
  });

  it('uses the same LAN commit for create previews and explicit clearing', async () => {
    lan.send.mockResolvedValue(true);
    renderProvider();
    expect(await capturedBluetooth?.sendFramesToBoard('p7r1')).toBe(false);
    expect(lan.send).not.toHaveBeenCalled();
    await takeTheWall();
    await settle();
    await act(async () => {
      expect(await capturedBluetooth?.sendFramesToBoard('p7r1')).toBe(true);
      expect(await capturedBluetooth?.clearBoard()).toBe(true);
    });
    expect(lan.send).toHaveBeenCalledWith('p7r1', undefined, undefined);
    expect(lan.send).toHaveBeenLastCalledWith('', false, undefined);
    await act(async () => capturedBluetooth?.releaseVirtualWall());
    expect(lan.release).toHaveBeenCalledTimes(1);
  });

  it('reasserts identical frames after the setup configuration changes', async () => {
    lan.send.mockResolvedValue(true);
    renderProvider();
    await takeTheWall();
    await settle();
    expect(lan.send).toHaveBeenCalledTimes(1);
    await act(async () => lan.invalidate?.(true));
    await settle();
    expect(lan.send).toHaveBeenCalledTimes(2);
  });

  it('discards a late physical acknowledgement after the wall was released', async () => {
    let complete!: (written: boolean) => void;
    lan.send.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    renderProvider();
    await takeTheWall();
    await act(async () => capturedBluetooth?.releaseVirtualWall());
    await act(async () => complete(true));
    await settle();
    expect(lan.release).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
  });

  it('coalesces a fast swipe, so the gym kiosk history gets two entries and not five', async () => {
    // The settle window stands in for the physical write's latency, which is the
    // only reason the existing drain loop coalesces at all. Without it every
    // climb a thumb passes through lands a durable board_climb_events row.
    const { rerender } = renderProvider();
    await takeTheWall();

    for (const index of [2, 3, 4, 5]) {
      queue.currentClimbQueueItem = makeQueueItem(`climb-${index}`);
      await act(async () => {
        rerender(
          createElement(BluetoothProvider, {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,20',
            boardUuid: 'board-uuid-1',
            hasLeds: false,
            children: createElement(BluetoothProbe, null) as ReactNode,
          }),
        );
      });
    }

    await settle(3);

    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
    const reportedUuids = presence.reportClimbForBoard.mock.calls.map((call) => call[1].climb.uuid);
    // The one it started on, and the one the thumb stopped on.
    expect(reportedUuids[0]).toBe('climb-1');
    expect(reportedUuids[reportedUuids.length - 1]).toBe('climb-5');
  });

  it('does not report the same climb twice', async () => {
    renderProvider();
    await takeTheWall();
    await settle(2);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  // #7039 review: a virtual hold's "write" is a 600 ms stand-in, so a
  // crewmate's climb landing on it is no transport timing.
  it('sends no relay timing for a crewmate’s climb on a virtual hold', async () => {
    clearRelayReceipt();
    const { rerender } = renderProvider();
    await takeTheWall();
    await settle();

    noteRelayReceipt({
      eventType: 'CurrentClimbChanged',
      incomingQueueItemUuid: 'queue-climb-2',
      localQueueItemUuid: 'queue-climb-1',
    });
    queue.currentClimbQueueItem = makeQueueItem('climb-2');
    await act(async () => {
      rerender(providerElement());
    });
    await settle(2);

    expect(presence.reportClimbForBoard.mock.calls.map((call) => call[1].climb.uuid)).toContain('climb-2');
    expect(analytics.track.mock.calls.filter(([eventName]) => eventName === 'Climb Relay Write Timed')).toEqual([]);
  });

  it('releases the holder slot and stops reporting when the wall is handed back', async () => {
    const { rerender } = renderProvider();
    await takeTheWall();
    await settle();
    presence.reportClimbForBoard.mockClear();

    await act(async () => {
      capturedBluetooth?.releaseVirtualWall();
    });

    expect(queue.reportWallDisconnect).toHaveBeenCalled();
    expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(42);
    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    // A hand-back is the climber's own: a drive it ends says nothing (board plan item 8).
    expect(takeLinkEnd()).toMatchObject({ deliberate: true, takenByPeer: false });

    queue.currentClimbQueueItem = makeQueueItem('climb-after-release');
    await act(async () => {
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          boardUuid: 'board-uuid-1',
          hasLeds: false,
          children: createElement(BluetoothProbe, null) as ReactNode,
        }),
      );
    });
    await settle();
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
  });

  it('writes nothing to the server when the wall is taken', async () => {
    // The blocking Bluetooth-review constraint, asserted on behaviour rather
    // than on the source text. An empty scan is weak evidence (box powered off,
    // out of range, the Android RN 0.86 scan regression), so the picker's offer
    // must never persist `hasLeds: false` — a wrong flip strips the Bluetooth
    // connect button from every climber at that gym. Board presence reports go
    // over the presence transport, not this client.
    renderProvider({ hasLeds: true });
    await takeTheWall();
    await settle();

    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    expect(graphql.request).not.toHaveBeenCalled();

    await act(async () => {
      capturedBluetooth?.releaseVirtualWall();
    });
    expect(graphql.request).not.toHaveBeenCalled();
  });

  it('takes the wall on a board that still claims to have lights', async () => {
    // The device picker offers this after a scan finds nothing, on a board whose
    // server flag has not been (and must not be) changed. Guarding the take on
    // `ledless` would make that offer inert on 99% of boards.
    renderProvider({ hasLeds: true });
    await takeTheWall();
    await settle();

    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    expect(capturedBluetooth?.ledless).toBe(false);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
  });

  it('never confirms a climb the user navigated away from mid-settle', async () => {
    const view = renderProvider();
    await takeTheWall();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
    });
    presence.reportClimbForBoard.mockClear();
    wallConfirm.emitWallConfirm.mockClear();

    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    });

    expect(wallConfirm.emitWallConfirm).not.toHaveBeenCalled();
    expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
  });
});

describe('BluetoothProvider — a real link always wins over a virtual hold', () => {
  beforeEach(async () => {
    await setHoldColorOverridesPreference({});
    vi.useFakeTimers();
    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    queue.sessionId = null;
    bluetooth.state.isConnected = false;
    bluetooth.state.sendFramesToBoard.mockReset();
    bluetooth.state.sendFramesToBoard.mockResolvedValue(true);
    bluetooth.state.connectInitialSendRef.current = null;
    presence.enabled = true;
    presence.boardId = 42;
    presence.holder = null;
    presence.reportClimbForBoard.mockClear();
    presence.reportClimbForBoard.mockResolvedValue(true);
    presence.reportDisconnectForBoard.mockClear();
    wallConfirm.emitWallConfirm.mockClear();
    viewer.profile = { id: 'me' };
    capturedBluetooth = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  function rerenderWith(rerender: (element: React.ReactElement) => void) {
    return act(async () => {
      rerender(
        createElement(BluetoothProvider, {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          boardUuid: 'board-uuid-1',
          hasLeds: false,
          children: createElement(BluetoothProbe, null) as ReactNode,
        }),
      );
    });
  }

  it('writes real bytes the moment BLE connects, even while the hold is still set', async () => {
    // The commit seam tests `isConnected` BEFORE the virtual hold, so the branch
    // is decided by the radio and not by whether the auto-release effect has run
    // yet. Both flags true for one commit must still reach the wall.
    const { rerender } = renderProvider();
    await takeTheWall();
    await settle();
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();

    bluetooth.state.isConnected = true;
    queue.currentClimbQueueItem = makeQueueItem('climb-connected');
    await rerenderWith(rerender);
    await settle();

    expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
      'p1r12-climb-connected',
      false,
      expect.any(AbortSignal),
      expect.objectContaining({ sendSource: 'auto' }),
    );
  });

  it('drops the virtual hold when BLE connects', async () => {
    const { rerender } = renderProvider();
    await takeTheWall();
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    resetLinkEndForTests();

    bluetooth.state.isConnected = true;
    await rerenderWith(rerender);

    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(capturedBluetooth?.canDriveWall).toBe(true);
    // A handoff to the radio ends no link: nothing is noted.
    expect(takeLinkEnd()).toBeNull();
  });

  it('gives the wall up when another signed-in climber takes the holder slot', async () => {
    // A virtual hold has no radio enforcing exclusivity: the server keeps one
    // last-write-wins holder, so the phone that lost it must stop reporting.
    const { rerender } = renderProvider();
    await takeTheWall();
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);

    presence.holder = { userId: 'someone-else' };
    presence.lastConnectionSeq = 1;
    await rerenderWith(rerender);

    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(42);
    // Not the climber's doing: a drive it ends is said (board plan item 8).
    expect(takeLinkEnd()).toMatchObject({ deliberate: false, takenByPeer: true });
  });

  it('watches the holder on a ledless board even when nothing is held here', async () => {
    // The bystander case: a climber who never took the wall still needs to see
    // that someone else is driving it, and the boards where that happens mostly
    // have no party session to carry the signal.
    presence.holder = { userId: 'someone-else' };
    renderProvider();
    await act(async () => {});
    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(capturedBluetooth?.wallHeldByOtherUser).toBe(true);
  });

  it("still reads as the peer's wall after losing it, not as an open one", async () => {
    // The release IS the consequence of the peer taking the slot, and the watch
    // has no reason to re-fire. Clearing the peer answer as part of releasing
    // would tell the climber the wall is free at the exact moment someone else
    // took it — the confusion this feature exists to remove.
    const { rerender } = renderProvider();
    await takeTheWall();

    presence.holder = { userId: 'someone-else' };
    presence.lastConnectionSeq = 1;
    await rerenderWith(rerender);

    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(capturedBluetooth?.wallHeldByOtherUser).toBe(true);
    expect(capturedBluetooth?.canDriveWall).toBe(false);
  });

  it('keeps the hold when the holder slot is this device, or anonymous', async () => {
    const { rerender } = renderProvider();
    await takeTheWall();

    presence.holder = { userId: 'me' };
    await rerenderWith(rerender);
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);

    // An anonymous holder carries no userId to compare — accepted, not guessed at.
    presence.holder = { userId: null };
    await rerenderWith(rerender);
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
  });

  it.each(['settled', 'settling'])(
    'writes the unchanged climb when Bluetooth replaces a %s virtual send',
    async (phase) => {
      const { rerender } = renderProvider();
      await takeTheWall();
      if (phase === 'settled') {
        await settle();
      }
      wallConfirm.emitWallConfirm.mockClear();

      const confirmCountsAtWrite: number[] = [];
      bluetooth.state.sendFramesToBoard.mockImplementation(async () => {
        confirmCountsAtWrite.push(wallConfirm.emitWallConfirm.mock.calls.length);
        return true;
      });
      bluetooth.state.isConnected = true;
      await rerenderWith(rerender);
      await settle();

      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledTimes(1);
      expect(bluetooth.state.sendFramesToBoard).toHaveBeenCalledWith(
        'p1r12-climb-1',
        false,
        expect.any(AbortSignal),
        expect.objectContaining({ sendSource: 'auto' }),
      );
      expect(confirmCountsAtWrite).toEqual([0]);
      expect(wallConfirm.emitWallConfirm).toHaveBeenCalledTimes(1);
      expect(presence.reportDisconnectForBoard).not.toHaveBeenCalled();
    },
  );

  it('keeps a virtual take while catch-up advances progress without a new holder change', async () => {
    presence.holder = { userId: 'earlier-peer' };
    presence.lastConnectionSeq = 2;
    presence.lastHolderChangeSeq = 2;
    const { rerender } = renderProvider({ hasLeds: true });
    await takeTheWall();

    // A history repair completes after the take. It adds no new holder event.
    presence.lastConnectionSeq = 13;
    await act(async () => rerender(providerElement({ hasLeds: true })));

    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    await settle();
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it('keeps a repaired-baseline take for a delayed old peer but releases for a newer peer', async () => {
    presence.holder = { userId: 'earlier-peer' };
    presence.lastConnectionSeq = 13;
    presence.lastHolderChangeSeq = 0;
    const { rerender } = renderProvider({ hasLeds: true });
    await takeTheWall();

    presence.holder = { userId: 'delayed-peer' };
    presence.lastHolderChangeSeq = 3;
    await act(async () => rerender(providerElement({ hasLeds: true })));
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);

    presence.holder = { userId: 'later-peer' };
    presence.lastConnectionSeq = 14;
    presence.lastHolderChangeSeq = 14;
    await act(async () => rerender(providerElement({ hasLeds: true })));
    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(takeLinkEnd()).toMatchObject({ deliberate: false, takenByPeer: true });
  });

  it('takes over an existing peer when the no-lights picker first mounts the watch', async () => {
    presence.holder = { userId: 'someone-else' };
    presence.lastConnectionSeq = 8;
    const { rerender } = renderProvider({ hasLeds: true });

    await takeTheWall();
    await settle();
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);

    // Even the same peer identity taking over again is a new handoff.
    presence.lastConnectionSeq = 10;
    await act(async () => rerender(providerElement({ hasLeds: true })));
    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
  });

  it.each(['holder seed', 'profile'])(
    'ignores a delayed initial %s observation after taking the wall',
    async (delayed) => {
      if (delayed === 'profile') {
        viewer.profile = null;
        presence.holder = { userId: 'someone-else' };
        presence.lastConnectionSeq = 8;
      }
      const { rerender } = renderProvider();
      await takeTheWall();

      if (delayed === 'profile') {
        viewer.profile = { id: 'me' };
      } else {
        presence.holder = { userId: 'someone-else' };
      }
      await rerenderWith(rerender);
      await settle();

      expect(capturedBluetooth?.virtualWallHeld).toBe(true);
      expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['undo', 'relight'] as const)('cancels a pending %s for every virtual hold release', async (operation) => {
    const previousClimb: BoardPresenceClimb = {
      climbUuid: 'previous',
      frames: 'p1r12',
      seq: 1,
      sentAt: '2026-09-08T00:00:00Z',
      angle: 40,
    };

    for (const release of ['user', 'peer', 'board', 'unmount'] as const) {
      presence.currentClimb = previousClimb;
      presence.holder = null;
      presence.lastConnectionSeq = 0;
      const view = renderProvider();
      await takeTheWall();
      await settle();
      presence.reportClimbForBoard.mockClear();

      let pendingWrite = Promise.resolve(false);
      act(() => {
        pendingWrite =
          operation === 'undo'
            ? capturedBluetooth!.undoWallChange()
            : capturedBluetooth!.relightPresenceClimb(previousClimb);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
      });
      await act(async () => {
        if (release === 'user') {
          capturedBluetooth?.releaseVirtualWall();
        }
        if (release === 'peer') {
          presence.holder = { userId: 'someone-else' };
          presence.lastConnectionSeq = 2;
          view.rerender(providerElement());
        }
        if (release === 'board') {
          presence.boardId = 99;
          view.rerender(providerElement({ boardUuid: 'another-board' }));
        }
        if (release === 'unmount') {
          view.unmount();
        }
      });
      await settle();

      expect(await pendingWrite, `${operation} after ${release}`).toBe(false);
      expect(presence.reportClimbForBoard, `${operation} after ${release}`).not.toHaveBeenCalled();
      view.unmount();
      presence.boardId = 42;
    }
  });

  it('releases the board captured at take when the rendered binding already changed', async () => {
    const view = renderProvider();
    await takeTheWall();
    await settle();
    presence.boardId = 99;
    await act(async () => view.rerender(providerElement({ boardUuid: 'another-board' })));
    expect(presence.reportDisconnectForBoard).toHaveBeenCalledWith(42);
    expect(presence.reportDisconnectForBoard).not.toHaveBeenCalledWith(99);
  });

  it('runs the deferred picker take once after the dismissed picker unmounts', async () => {
    bluetooth.state.pickerState = {
      devices: [],
      isScanning: false,
      handleSelect: vi.fn(),
      handleCancel: vi.fn(),
      sessionId: 1,
      showAllBoards: false,
      mode: 'list',
      presented: true,
      closing: false,
      handleDisplaced: vi.fn(),
      handleClosed: vi.fn(),
    };
    const view = renderProvider({ hasLeds: true });
    expect(view.getByTestId('device-picker')).toBeTruthy();

    act(() => capturedPickerHost?.onNoLeds());
    bluetooth.state.pickerState = null;
    await act(async () => view.rerender(providerElement({ hasLeds: true })));
    expect(view.queryByTestId('device-picker')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHEET_SETTLE_MS - 1);
    });
    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
    await settle();
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it.each(['board switch', 'unmount', 'Bluetooth connect'])(
    'cancels the deferred picker take on %s',
    async (change) => {
      const view = renderProvider({ hasLeds: true });
      act(() => capturedPickerHost?.onNoLeds());
      await act(async () => {
        if (change === 'board switch') {
          view.rerender(providerElement({ boardUuid: 'another-board', hasLeds: true }));
        }
        if (change === 'unmount') {
          view.unmount();
        }
        if (change === 'Bluetooth connect') {
          bluetooth.state.isConnected = true;
          view.rerender(providerElement({ hasLeds: true }));
        }
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SHEET_SETTLE_MS + SETTLE_MS);
      });
      expect(capturedBluetooth?.virtualWallHeld).toBe(false);
      if (change !== 'Bluetooth connect') {
        expect(presence.reportClimbForBoard).not.toHaveBeenCalled();
      }
    },
  );
});

describe('BluetoothProvider — an LED board lit by a wall device', () => {
  const wallDeviceBoard = { hasLeds: true, litByWallDevice: true } as const;

  beforeEach(async () => {
    await setHoldColorOverridesPreference({});
    vi.useFakeTimers();
    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    queue.sessionId = null;
    bluetooth.state.isConnected = false;
    bluetooth.state.loading = false;
    bluetooth.state.sendFramesToBoard.mockReset();
    bluetooth.state.sendFramesToBoard.mockResolvedValue(true);
    bluetooth.state.connectInitialSendRef.current = null;
    presence.enabled = true;
    presence.boardId = 42;
    presence.holder = null;
    presence.lastConnectionSeq = 0;
    presence.reportClimbForBoard.mockClear();
    presence.reportClimbForBoard.mockResolvedValue(true);
    presence.reportDisconnectForBoard.mockClear();
    analytics.track.mockClear();
    viewer.profile = { id: 'me' };
    capturedBluetooth = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('drives without Bluetooth: the take reports the climb to the feed the device reads, writing no bytes', async () => {
    renderProvider(wallDeviceBoard);
    expect(capturedBluetooth?.ledless).toBe(true);
    expect(capturedBluetooth?.wallDevice).toBe(true);

    await takeTheWall();
    await settle();

    expect(capturedBluetooth).toMatchObject({ virtualWallHeld: true, reportedVirtualBoardUuid: 'board-uuid-1' });
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    expect(bluetooth.state.sendFramesToBoard).not.toHaveBeenCalled();
    // `ledless` stays the server's no-light-kit flag; the device is said apart.
    expect(analytics.track).toHaveBeenCalledWith(
      'Wall Taken',
      expect.objectContaining({ ledless: false, wallDevice: true }),
    );
  });

  it('keeps Bluetooth on an LED board without the flag', () => {
    renderProvider({ hasLeds: true });
    expect(capturedBluetooth?.ledless).toBe(false);
    expect(capturedBluetooth?.wallDevice).toBe(false);
  });

  it('hands the hold to Bluetooth when a link comes up', async () => {
    const view = renderProvider(wallDeviceBoard);
    await takeTheWall();
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);

    bluetooth.state.isConnected = true;
    await act(async () => view.rerender(providerElement(wallDeviceBoard)));

    expect(capturedBluetooth?.virtualWallHeld).toBe(false);
    expect(capturedBluetooth?.canDriveWall).toBe(true);
    expect(analytics.track).toHaveBeenCalledWith(
      'Wall Released',
      expect.objectContaining({ reason: 'ble_connected', ledless: false, wallDevice: true }),
    );
  });

  it('never tells the phone holding the radio that someone else has the wall', async () => {
    // A crewmate's virtual take lands in the server's holder slot, but this
    // phone's live link is what lights the LEDs. Put on board and the drive
    // runner read this value, so it must not refuse the radio's owner.
    presence.holder = { userId: 'someone-else' };
    presence.lastConnectionSeq = 1;
    const view = renderProvider(wallDeviceBoard);
    await act(async () => {});
    expect(capturedBluetooth?.wallHeldByOtherUser).toBe(true);

    bluetooth.state.isConnected = true;
    await act(async () => view.rerender(providerElement(wallDeviceBoard)));
    expect(capturedBluetooth?.wallHeldByOtherUser).toBe(false);
  });
});

describe('BluetoothProvider — a rejected report re-stamps membership once', () => {
  beforeEach(async () => {
    await setHoldColorOverridesPreference({});
    vi.useFakeTimers();
    queue.currentClimbQueueItem = makeQueueItem('climb-1');
    queue.sessionId = null;
    bluetooth.state.isConnected = false;
    bluetooth.state.sendFramesToBoard.mockReset();
    bluetooth.state.sendFramesToBoard.mockResolvedValue(true);
    bluetooth.state.connectInitialSendRef.current = null;
    presence.enabled = true;
    presence.boardId = 42;
    presence.holder = null;
    presence.reportClimbForBoard.mockClear();
    presence.reportDisconnectForBoard.mockClear();
    presence.restampBoardMembershipByUuid.mockClear();
    presence.restampBoardMembershipByUuid.mockResolvedValue(true);
    viewer.profile = { id: 'me' };
    capturedBluetooth = null;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('retries exactly once and leaves the board binding intact', async () => {
    // Anonymous emitters are keyed conn:{connectionId} and lose membership on a
    // socket reconnect. The re-stamp must NOT go through beginResolution, which
    // would clear boardId and blank the wall screen mid-hold.
    presence.reportClimbForBoard.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    renderProvider();
    await takeTheWall();
    await settle();

    expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledTimes(1);
    expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledWith({ boardUuid: 'board-uuid-1' });
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(2);
    expect(capturedBluetooth?.virtualWallHeld).toBe(true);
  });

  it('gives up when the re-stamp itself throws', async () => {
    // The websocket dropped, or the resolve failed outright. One retry attempt,
    // no report, and the hold survives so the next climb change can try again.
    presence.reportClimbForBoard.mockResolvedValue(false);
    presence.restampBoardMembershipByUuid.mockRejectedValue(new Error('socket closed'));

    renderProvider();
    await takeTheWall();
    await settle(2);

    expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
    expect(capturedBluetooth).toMatchObject({ virtualWallHeld: true, reportedVirtualBoardUuid: null });
  });

  it('gives up rather than hammering when the re-stamp says the board moved', async () => {
    presence.reportClimbForBoard.mockResolvedValue(false);
    presence.restampBoardMembershipByUuid.mockResolvedValue(false);

    renderProvider();
    await takeTheWall();
    await settle(2);

    expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledTimes(1);
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it.each(['release', 'board switch'])('does not retry a membership refresh that finishes after %s', async (change) => {
    let finishRestamp: ((sameBoard: boolean) => void) | undefined;
    presence.restampBoardMembershipByUuid.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishRestamp = resolve;
        }),
    );
    presence.reportClimbForBoard.mockResolvedValue(false);
    const view = renderProvider();
    await takeTheWall();
    await settle();
    expect(presence.restampBoardMembershipByUuid).toHaveBeenCalledTimes(1);

    await act(async () => {
      if (change === 'release') {
        capturedBluetooth?.releaseVirtualWall();
      } else {
        view.rerender(providerElement({ boardUuid: 'another-board' }));
      }
    });
    await act(async () => {
      finishRestamp?.(true);
    });
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });

  it('ignores a report rejection received after releasing its hold', async () => {
    let finishReport: ((accepted: boolean) => void) | undefined;
    presence.reportClimbForBoard.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishReport = resolve;
        }),
    );
    renderProvider();
    await takeTheWall();
    await settle();
    await act(async () => {
      capturedBluetooth?.releaseVirtualWall();
    });
    await act(async () => {
      finishReport?.(false);
    });

    expect(presence.restampBoardMembershipByUuid).not.toHaveBeenCalled();
    expect(presence.reportClimbForBoard).toHaveBeenCalledTimes(1);
  });
});
