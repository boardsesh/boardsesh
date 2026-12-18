// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type {
  BoardControlEvent,
  WidgetMirrorEvent,
  WidgetQueueNavigateEvent,
} from '../../../../modules/live-activity/src/index';
import { LiveActivityBridge } from '../live-activity-bridge';
import { resetLastPickForTests, setLastPick } from '../../last-pick-store';
import {
  enterDriveMode,
  getDriveMode,
  getLastDriveModeExitReason,
  markDriveLive,
  resetDriveModeForTests,
} from '../../../components/play-drawer/drive-mode-store';

function makeItem(index: number): ClimbQueueItem {
  return {
    uuid: `queue-item-${index}`,
    climb: { uuid: `climb-${index}` },
  } as unknown as ClimbQueueItem;
}

const queue = vi.hoisted(() => ({
  sessionId: 'session-1' as string | null,
  mirrorCurrentClimb: vi.fn(async (): Promise<boolean> => true),
  dispatchWidgetMirror: vi.fn(async () => true),
  dispatchWidgetNavigation: vi.fn(),
  state: {
    serverSequence: 4,
    queue: [] as ClimbQueueItem[],
    currentClimbQueueItem: null as ClimbQueueItem | null,
  },
}));

const platform = vi.hoisted(() => ({ android: true }));

const widget = vi.hoisted(() => ({
  mirrorListener: null as null | ((event: WidgetMirrorEvent) => void),
  pendingMirror: vi.fn(async (): Promise<WidgetMirrorEvent | null> => null),
  acknowledgeMirror: vi.fn(async () => {}),
  acknowledgeMirrorRequest: vi.fn(async () => {}),
  listener: null as null | ((event: WidgetQueueNavigateEvent) => void),
  boardControlListener: null as null | ((event: BoardControlEvent) => void),
  useLiveActivity: vi.fn((_args: unknown) => ({ activityStartCount: 0 })),
  updateRestTimer: vi.fn(async (_options: unknown) => {}),
}));

// Stand-in for the bluetooth context the lightbulb tap drives.
const bt = vi.hoisted(() => ({
  boardName: 'kilter' as string | undefined,
  isConnected: true,
  loading: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  armUndoWallChangeToast: vi.fn(),
  reassertWall: vi.fn(),
  reconnectSerialForCurrentBoard: 'serial-123' as string | null,
  reconnectDeviceIdForCurrentBoard: null as string | null,
  nativeBoardForgets: 0,
}));

const boardState = vi.hoisted(() => ({
  boardConnection: 'connectedByMe' as 'connectedByMe' | 'heldByPeer' | 'disconnected',
  inAppBoardConnection: 'connectedByMe' as 'connectedByMe' | 'heldByPeer' | 'disconnected',
  ledless: false,
  holderDisplayName: null as string | null,
  hasBluetooth: true,
  // Relay mode (#7220): the holder this phone relays through / is blocked by.
  relayHolder: null as null | { userId: string | null; displayName: string | null },
  relayBlocker: null as null | { userId: string | null; displayName: string | null },
}));

const relayPath = vi.hoisted(() => ({ relayClimbThroughHolder: vi.fn((_item: unknown) => true) }));

const climbRender = vi.hoisted(() => ({
  overlayUri: null as string | null,
  overlayLoadKey: null as string | null,
  backgroundPaths: [] as string[],
  verifyOverlayForNativeUse: vi.fn((uri: string | null) => uri),
  useNativeClimbRender: vi.fn(),
}));

const analytics = vi.hoisted(() => ({ track: vi.fn() }));

// The #3314 binary-capability probe. Default true = a binary whose Swift BLE
// layer drives every board; the old-binary test flips it per test.
const bleProbe = vi.hoisted(() => ({
  nativeBleSupportsBoard: vi.fn((_boardName: string | undefined) => true),
}));

const renderSettings = vi.hoisted(() => ({
  mode: 'aura' as 'aura' | 'classic',
}));

vi.mock('../../ble/adapter-factory', () => ({
  nativeBleSupportsBoard: bleProbe.nativeBleSupportsBoard,
}));

vi.mock('../../board-render-settings', () => ({
  useBoardRenderSettings: () => ({ settings: { mode: renderSettings.mode }, loaded: true }),
  requestedBoardRenderMode: (settings: { mode: string }) => (settings.mode === 'classic' ? 'classic' : 'aura'),
}));

vi.mock('react-native', () => ({ AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) } }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../analytics', () => ({ track: analytics.track }));

vi.mock('../../../providers/queue-provider', () => ({
  useQueue: () => ({
    state: queue.state,
    sessionId: queue.sessionId,
    mirrorCurrentClimb: queue.mirrorCurrentClimb,
    dispatchWidgetMirror: queue.dispatchWidgetMirror,
    dispatchWidgetNavigation: queue.dispatchWidgetNavigation,
  }),
}));

vi.mock('../../../components/ble/use-board-connection-state', () => ({
  useBoardConnectionState: () => ({
    bluetooth: boardState.hasBluetooth ? bt : null,
    localConnected: boardState.boardConnection === 'connectedByMe',
    pending: bt.loading,
    sessionId: queue.sessionId,
    boardConnection: boardState.boardConnection,
    // Deliberately divergent from `boardConnection`: on a wall with no LED light
    // kit the in-app surfaces read a virtual hold as "you're driving" while the
    // BLE-only value stays disconnected. The bridge must read the BLE-only one.
    inAppBoardConnection: boardState.ledless ? boardState.inAppBoardConnection : boardState.boardConnection,
    ledless: boardState.ledless,
    wallHeldLocally: boardState.ledless && boardState.inAppBoardConnection === 'connectedByMe',
    wallHeldByOtherUser: false,
    canDriveWall: boardState.boardConnection === 'connectedByMe' || boardState.ledless,
    lit: (boardState.ledless ? boardState.inAppBoardConnection : boardState.boardConnection) !== 'disconnected',
    holderDisplayName: boardState.holderDisplayName,
    boardRelayHolder: boardState.relayHolder,
    relayConnectBlocker: boardState.relayBlocker,
  }),
}));

vi.mock('../../board-relay/relay-path-store', () => ({
  relayClimbThroughHolder: relayPath.relayClimbThroughHolder,
}));

vi.mock('../../../hooks/use-native-climb-render', () => ({
  useNativeClimbRender: (params: unknown) => {
    climbRender.useNativeClimbRender(params);
    return {
      overlayUri: climbRender.overlayUri,
      overlayLoadKey: climbRender.overlayLoadKey,
      onOverlayLoad: vi.fn(),
      onOverlayError: vi.fn(),
      verifyOverlayForNativeUse: climbRender.verifyOverlayForNativeUse,
      backgroundPaths: climbRender.backgroundPaths,
      missingBackgroundCount: 0,
    };
  },
}));

vi.mock('../use-live-activity', () => ({
  useLiveActivity: (args: unknown) => widget.useLiveActivity(args),
}));

// The keep-lighting leaf has its own tests; keep it out of the bridge's.
vi.mock('../live-activity-lighting', () => ({ LiveActivityLightingSync: () => null }));

vi.mock('../live-activity-plugin', () => ({
  // The rest timer leaf has its own tests; keep it quiet here.
  sessionPresenceSupportsRestTimer: false,
  updateLiveActivityRestTimer: widget.updateRestTimer,
  getPendingWidgetMirror: widget.pendingMirror,
  acknowledgeWidgetMirror: widget.acknowledgeMirror,
  acknowledgeWidgetMirrorRequest: widget.acknowledgeMirrorRequest,
  addWidgetMirrorListener: (listener: (event: WidgetMirrorEvent) => void) => {
    widget.mirrorListener = listener;
    return () => {
      widget.mirrorListener = null;
    };
  },
  addWidgetQueueNavigateListener: (listener: (event: WidgetQueueNavigateEvent) => void) => {
    widget.listener = listener;
    return () => {
      widget.listener = null;
    };
  },
  addBoardControlListener: (listener: (event: BoardControlEvent) => void) => {
    widget.boardControlListener = listener;
    return () => {
      widget.boardControlListener = null;
    };
  },
  get isAndroidSessionPresence() {
    return platform.android;
  },
}));

const climbItem = makeItem(0);

function renderBridge() {
  return render(<LiveActivityBridge boardName="kilter" layoutId={1} sizeId={10} setIds="1,2" />);
}

describe('LiveActivityBridge widget navigation (always-live)', () => {
  const threeItemQueue = [makeItem(0), makeItem(1), makeItem(2)];

  beforeEach(() => {
    platform.android = true;
    queue.sessionId = 'session-1';
    queue.state = { serverSequence: 4, queue: threeItemQueue, currentClimbQueueItem: threeItemQueue[0] };
    queue.dispatchWidgetNavigation.mockClear();
    widget.listener = null;
    widget.boardControlListener = null;
    widget.useLiveActivity.mockClear();
    boardState.boardConnection = 'connectedByMe';
    boardState.inAppBoardConnection = 'connectedByMe';
    boardState.ledless = false;
    boardState.holderDisplayName = null;
    boardState.hasBluetooth = true;
    bt.connect.mockClear();
    bt.armUndoWallChangeToast.mockClear();
    bt.reassertWall.mockClear();
    bt.reconnectSerialForCurrentBoard = 'serial-123';
    bt.reconnectDeviceIdForCurrentBoard = null;
    bt.loading = false;
    bt.nativeBoardForgets = 0;
    bleProbe.nativeBleSupportsBoard.mockReturnValue(true);
    renderSettings.mode = 'aura';
  });

  // Owner decision A: the MiniPlayer shows the climber's last pick, but the
  // Lock Screen / Live Activity keeps showing the wall's climb (the queue's current).
  it('keeps the Lock Screen on the queue’s current while the bar shows a last pick', () => {
    setLastPick({
      item: threeItemQueue[2],
      suggestionSource: null,
      commitOptions: undefined,
      mirrored: false,
      currentAtPick: threeItemQueue[0].uuid,
      wallAtPick: null,
      pickedAt: 0,
    });
    try {
      renderBridge();
      expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ currentClimbQueueItem: threeItemQueue[0] }),
      );
    } finally {
      resetLastPickForTests();
    }
  });

  it('passes connectedByMe + enables widget navigation when this device holds the board', () => {
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'connectedByMe',
        widgetNavigationAllowed: true,
        holderDisplayName: null,
      }),
    );
  });

  it('hides widget navigation (and surfaces the holder) once a peer takes the board', () => {
    boardState.boardConnection = 'heldByPeer';
    boardState.holderDisplayName = 'Alex';
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'heldByPeer',
        widgetNavigationAllowed: false,
        holderDisplayName: 'Alex',
      }),
    );
  });

  it('hides widget navigation for Woods on a binary whose Swift encoder cannot drive it', () => {
    // Previous/Next write the wall from Swift App Intents. A pre-#3314 binary's
    // BoardBleEncoding has no Woods encoder — it would fall through to Aurora
    // and light the wrong holds — and OTA'd JS can be newer than the installed
    // native build, so holding the board is not enough for these controls.
    boardState.boardConnection = 'connectedByMe';
    bleProbe.nativeBleSupportsBoard.mockReturnValue(false);
    render(<LiveActivityBridge boardName="woods" layoutId={1} sizeId={2} setIds="1" />);

    expect(bleProbe.nativeBleSupportsBoard).toHaveBeenCalledWith('woods');
    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'connectedByMe',
        widgetNavigationAllowed: false,
      }),
    );
  });

  it('enables widget navigation for Woods on a binary whose Swift encoder drives it (#3314)', () => {
    boardState.boardConnection = 'connectedByMe';
    render(<LiveActivityBridge boardName="woods" layoutId={1} sizeId={2} setIds="1" />);

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'connectedByMe',
        widgetNavigationAllowed: true,
      }),
    );
  });

  it("passes the climber's saved board look through to the live activity", () => {
    renderSettings.mode = 'classic';
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(expect.objectContaining({ renderMode: 'classic' }));
  });

  it('hides widget navigation when nobody is driving the board', () => {
    boardState.boardConnection = 'disconnected';
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'disconnected',
        widgetNavigationAllowed: false,
      }),
    );
  });

  // #7087: with no remembered board, a background reconnect could only end in
  // the board list on a paused activity, so the Android bulb opens the app.
  it('tells the Android notification bulb to open the app when no board is remembered', () => {
    boardState.boardConnection = 'disconnected';
    bt.reconnectSerialForCurrentBoard = null;
    bt.reconnectDeviceIdForCurrentBoard = null;
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ boardConnection: 'disconnected', bulbOpensApp: true, boardConnecting: false }),
    );
  });

  it('keeps the background reconnect for a remembered Aurora serial or MoonBoard device id', () => {
    boardState.boardConnection = 'disconnected';
    renderBridge();
    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ bulbOpensApp: false }));

    bt.reconnectSerialForCurrentBoard = null;
    bt.reconnectDeviceIdForCurrentBoard = 'moon-device';
    renderBridge();
    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ bulbOpensApp: false }));
  });

  it('marks the Android notification bulb as connecting while a connect runs', () => {
    boardState.boardConnection = 'disconnected';
    bt.loading = true;
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ boardConnecting: true }));
    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        androidNotification: expect.objectContaining({ connectingLabel: 'mobile.session.notification.connecting' }),
      }),
    );
  });

  it('pins both bulb flags to false on iOS, where ActivityKit draws its own bulb', () => {
    platform.android = false;
    boardState.boardConnection = 'disconnected';
    bt.reconnectSerialForCurrentBoard = null;
    bt.loading = true;
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ bulbOpensApp: false, boardConnecting: false }),
    );
  });

  // The iOS card reads native's pairing only when it redraws: each native
  // forget of the board the app kept must reach useLiveActivity as a change.
  it('hands iOS the count of native forgets so the card redraws, and Android none', () => {
    platform.android = false;
    bt.nativeBoardForgets = 2;
    renderBridge();
    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ nativePairingRevision: 2 }));

    platform.android = true;
    renderBridge();
    expect(widget.useLiveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ nativePairingRevision: 0 }));
  });

  it.each([
    { action: 'next', currentIndex: 1 },
    { action: 'previous', currentIndex: 0 },
  ] as const)('dispatches one absolute Android $action with the echo ID', ({ action, currentIndex }) => {
    renderBridge();
    const correlationId = 'widget-navigate';
    act(() => widget.listener?.({ action, currentIndex, correlationId }));
    const target = threeItemQueue[currentIndex];
    expect(queue.dispatchWidgetNavigation).toHaveBeenCalledExactlyOnceWith(target, correlationId, {
      sendMutation: true,
    });
  });

  it('drops stale iOS navigation before a live relayed drive can follow the changed climb', () => {
    platform.android = false;
    boardState.boardConnection = 'disconnected';
    renderBridge();
    enterDriveMode({ startedBy: 'tap', sessionId: 'session-1', boardId: 7, relayed: true });
    markDriveLive({});
    try {
      expect(getDriveMode()).toMatchObject({ phase: 'live', relayed: true, windowMs: null });
      const press = { action: 'next', currentIndex: 1, correlationId: 'ios-relay' } as const;
      act(() => widget.listener?.({ ...press, pressSettledAtMs: Date.now() - 60_000 }));
      expect(queue.dispatchWidgetNavigation).not.toHaveBeenCalled();
      act(() => widget.listener?.({ ...press, pressSettledAtMs: Date.now() }));
      expect(queue.dispatchWidgetNavigation).toHaveBeenCalledExactlyOnceWith(threeItemQueue[1], 'ios-relay');
    } finally {
      resetDriveModeForTests();
    }
  });

  it('keeps direct iOS navigation local and drops a stale relay after changing links', () => {
    platform.android = false;
    renderBridge();
    const press = { action: 'next', currentIndex: 1, pressSettledAtMs: Date.now() - 60_000 } as const;
    act(() => {
      widget.listener?.({ ...press, correlationId: 'old-relay', relayed: true });
      widget.listener?.({ ...press, correlationId: 'ios-native' });
    });
    expect(queue.dispatchWidgetNavigation).toHaveBeenCalledExactlyOnceWith(threeItemQueue[1], 'ios-native');
  });

  it('uses the absolute target even when the server echo selected it first', () => {
    queue.state.currentClimbQueueItem = threeItemQueue[1];
    renderBridge();
    act(() => {
      widget.listener?.({ action: 'next', currentIndex: 1, correlationId: 'android-native' });
    });
    expect(queue.dispatchWidgetNavigation).toHaveBeenCalledExactlyOnceWith(threeItemQueue[1], 'android-native', {
      sendMutation: true,
    });
  });

  it('ignores out-of-range indices instead of wrapping or crashing', () => {
    renderBridge();

    act(() => {
      widget.listener?.({ action: 'next', currentIndex: 99, correlationId: 'widget-navigate' });
      widget.listener?.({ action: 'previous', currentIndex: -1, correlationId: 'widget-navigate' });
    });

    expect(queue.dispatchWidgetNavigation).not.toHaveBeenCalled();
  });

  it('keeps widget navigation enabled in a party session while this device holds the board', () => {
    // Navigation IS gated on holding the board (boardConnection ===
    // 'connectedByMe', set in beforeEach) — being in a party session doesn't
    // disable it. The heldByPeer/disconnected cases above cover the gate.
    boardState.boardConnection = 'connectedByMe';
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        widgetNavigationAllowed: true,
        isPartySession: true,
      }),
    );
  });

  it('allows widget navigation outside sessions', () => {
    queue.sessionId = null;
    renderBridge();

    act(() => {
      widget.listener?.({ action: 'next', currentIndex: 1, correlationId: 'widget-navigate' });
    });

    expect(queue.dispatchWidgetNavigation).toHaveBeenCalledWith(threeItemQueue[1], 'widget-navigate', {
      sendMutation: true,
    });
    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        widgetNavigationAllowed: true,
        isPartySession: false,
      }),
    );
  });
});

describe('LiveActivityBridge lightbulb (boardControl)', () => {
  beforeEach(() => {
    queue.sessionId = 'session-1';
    queue.state = { serverSequence: 4, queue: [climbItem], currentClimbQueueItem: climbItem };
    widget.boardControlListener = null;
    widget.useLiveActivity.mockClear();
    boardState.boardConnection = 'connectedByMe';
    boardState.holderDisplayName = null;
    boardState.hasBluetooth = true;
    bt.connect.mockClear();
    bt.armUndoWallChangeToast.mockClear();
    bt.reassertWall.mockClear();
    bt.reconnectSerialForCurrentBoard = 'serial-123';
    bt.reconnectDeviceIdForCurrentBoard = null;
    analytics.track.mockClear();
    climbRender.overlayUri = null;
    climbRender.overlayLoadKey = null;
    climbRender.backgroundPaths = [];
    climbRender.useNativeClimbRender.mockClear();
  });

  it('threads the on-device thumbnail (overlay + background paths) to the notification', () => {
    climbRender.overlayUri = 'file:///cache/overlay.png';
    climbRender.overlayLoadKey = '7:0';
    climbRender.backgroundPaths = ['/assets/kilter-bg.png'];
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        androidThumbnailOverlayPath: 'file:///cache/overlay.png',
        androidThumbnailOverlayLoadKey: '7:0',
        androidThumbnailBackgroundPaths: ['/assets/kilter-bg.png'],
      }),
    );
    expect(climbRender.useNativeClimbRender).toHaveBeenCalledWith(expect.objectContaining({ verifyOverlayFile: true }));
  });

  it('forwards the localized lightbulb labels + on-wall template to the notification', () => {
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        androidNotification: expect.objectContaining({
          relightLabel: 'mobile.session.notification.relight',
          reconnectLabel: 'mobile.session.notification.reconnect',
          onWallTemplate: 'mobile.session.notification.onWall',
          // The header's line while driving the wall (2.7), timed or
          // open-ended. Left out, Android falls back to English.
          lightDrivingLabel: 'mobile.session.notification.drivingTheWall',
          // The lit bulb while driving: a tap stops driving.
          stopDrivingLabel: 'mobile.session.notification.stopDriving',
        }),
      }),
    );
  });

  it('reconnect: re-lights via connect to the remembered board serial', () => {
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reconnect', correlationId: 'bulb-1' });
    });

    expect(bt.armUndoWallChangeToast).toHaveBeenCalledTimes(1);
    expect(bt.connect).toHaveBeenCalledTimes(1);
    expect(bt.connect).toHaveBeenCalledWith(undefined, undefined, 'serial-123', undefined);
    expect(bt.reassertWall).not.toHaveBeenCalled();
  });

  it('reconnect: counts the tap as Board Connect Tapped from the notification (#5654)', () => {
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reconnect', correlationId: 'bulb-tracked' });
    });

    expect(analytics.track).toHaveBeenCalledWith('Board Connect Tapped', {
      surface: 'notification',
      boardName: 'kilter',
      reconnect: true,
    });
  });

  it('reassert: is not a connect, so no Board Connect Tapped', () => {
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reassert', correlationId: 'bulb-untracked' });
    });

    expect(analytics.track).not.toHaveBeenCalledWith('Board Connect Tapped', expect.anything());
  });

  it('reconnect: falls back to undefined serial (board picker) when none is remembered', () => {
    bt.reconnectSerialForCurrentBoard = null;
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reconnect', correlationId: 'bulb-2' });
    });

    expect(bt.connect).toHaveBeenCalledWith(undefined, undefined, undefined, undefined);
    expect(analytics.track).toHaveBeenCalledWith(
      'Board Connect Tapped',
      expect.objectContaining({ surface: 'notification', reconnect: false }),
    );
  });

  it('reconnect: forwards a remembered MoonBoard device id (no serial)', () => {
    bt.reconnectSerialForCurrentBoard = null;
    bt.reconnectDeviceIdForCurrentBoard = 'moon-abc';
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reconnect', correlationId: 'bulb-3' });
    });

    expect(bt.connect).toHaveBeenCalledWith(undefined, undefined, undefined, 'moon-abc');
  });

  it('reassert: re-pushes the current climb without reconnecting (no undo toast — nothing changed)', () => {
    renderBridge();

    act(() => {
      widget.boardControlListener?.({ action: 'reassert', correlationId: 'bulb-3' });
    });

    expect(bt.armUndoWallChangeToast).not.toHaveBeenCalled();
    expect(bt.reassertWall).toHaveBeenCalledTimes(1);
    // No connect of its own behind it, so nothing carries to a later link.
    expect(bt.reassertWall).toHaveBeenCalledWith();
    expect(bt.connect).not.toHaveBeenCalled();
  });

  describe('stopDriving (the lit bulb while this phone drives)', () => {
    beforeEach(() => resetDriveModeForTests());

    function liveDrive(windowMs: number | null, now = Date.now()) {
      enterDriveMode({
        startedBy: 'tap',
        sessionId: 'session-1',
        boardId: 7,
        windowMs,
        windowSetting: windowMs === null ? null : 'putOnBoardKeepsLighting',
        now,
      });
      markDriveLive({ now });
    }

    it('stops a live drive as the frosted button does, without re-lighting', () => {
      liveDrive(45_000);
      renderBridge();
      act(() => {
        widget.boardControlListener?.({ action: 'stopDriving', correlationId: 'bulb-stop' });
      });
      expect(getDriveMode()).toBeNull();
      expect(getLastDriveModeExitReason()).toBe('stopped');
      expect(bt.reassertWall).not.toHaveBeenCalled();
      expect(bt.connect).not.toHaveBeenCalled();
    });

    it('re-lights when the drive was already over: nothing drives, or the time ran out on the wall clock', () => {
      renderBridge();
      act(() => {
        widget.boardControlListener?.({ action: 'stopDriving', correlationId: 'bulb-none' });
      });
      expect(bt.reassertWall).toHaveBeenCalledTimes(1);
      expect(getLastDriveModeExitReason()).toBeNull();

      // Android paused JS timers: the drive's end passed, the watcher never fired.
      liveDrive(45_000, Date.now() - 60_000);
      act(() => {
        widget.boardControlListener?.({ action: 'stopDriving', correlationId: 'bulb-over' });
      });
      expect(bt.reassertWall).toHaveBeenCalledTimes(2);
      expect(getLastDriveModeExitReason()).toBeNull();
    });
  });

  describe('relay (#7220): a phone that lights the board through the phone that holds it', () => {
    beforeEach(() => {
      resetDriveModeForTests();
      relayPath.relayClimbThroughHolder.mockClear();
      boardState.boardConnection = 'disconnected';
      boardState.relayHolder = { userId: 'sam', displayName: 'Sam' };
      boardState.relayBlocker = { userId: 'sam', displayName: 'Sam' };
    });
    afterEach(() => {
      boardState.relayHolder = null;
      boardState.relayBlocker = null;
    });

    it('tells native the board is held and relayed, and never arms Bluetooth Next / Previous', () => {
      renderBridge();
      expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({
          boardConnection: 'heldByPeer',
          holderDisplayName: 'Sam',
          boardRelay: 'relaying',
          widgetNavigationAllowed: false,
        }),
      );
    });

    it('a blocked phone reads held with `blocked`, never disconnected', () => {
      boardState.relayHolder = null;
      renderBridge();
      expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ boardConnection: 'heldByPeer', holderDisplayName: 'Sam', boardRelay: 'blocked' }),
      );
    });

    it('sends no relay with no holder, as today', () => {
      boardState.relayHolder = null;
      boardState.relayBlocker = null;
      renderBridge();
      expect(widget.useLiveActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ boardConnection: 'disconnected', boardRelay: null }),
      );
    });

    it('the relay bulb sends the climb on the card to the holder, and never connects', () => {
      renderBridge();
      act(() => {
        widget.boardControlListener?.({ action: 'relay', correlationId: 'bulb-relay' });
      });
      expect(relayPath.relayClimbThroughHolder).toHaveBeenCalledWith(null);
      expect(bt.connect).not.toHaveBeenCalled();
      expect(bt.reassertWall).not.toHaveBeenCalled();
    });

    it('the relay bulb stops a relayed drive first, like every bulb', () => {
      enterDriveMode({ startedBy: 'tap', sessionId: 'session-1', boardId: 7, relayed: true });
      markDriveLive({});
      renderBridge();
      act(() => {
        widget.boardControlListener?.({ action: 'relay', correlationId: 'bulb-relay-stop' });
      });
      expect(getDriveMode()).toBeNull();
      expect(getLastDriveModeExitReason()).toBe('stopped');
      expect(relayPath.relayClimbThroughHolder).not.toHaveBeenCalled();
      expect(bt.connect).not.toHaveBeenCalled();
    });
  });

  it('is a no-op (no throw) when no board is selected', () => {
    boardState.hasBluetooth = false;
    renderBridge();

    expect(() => {
      act(() => {
        widget.boardControlListener?.({ action: 'reconnect', correlationId: 'bulb-4' });
        widget.boardControlListener?.({ action: 'reassert', correlationId: 'bulb-5' });
      });
    }).not.toThrow();
    expect(bt.connect).not.toHaveBeenCalled();
    expect(bt.reassertWall).not.toHaveBeenCalled();
  });
});

describe('LiveActivityBridge session-presence gating', () => {
  beforeEach(() => {
    queue.sessionId = 'session-1';
    queue.state = { serverSequence: 4, queue: [], currentClimbQueueItem: null };
    widget.useLiveActivity.mockClear();
    boardState.boardConnection = 'connectedByMe';
    boardState.holderDisplayName = null;
  });

  it('keeps a solo queue (no session) out of session presence', () => {
    queue.sessionId = null;
    queue.state = { serverSequence: 4, queue: [climbItem], currentClimbQueueItem: climbItem };
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        isSessionActive: false,
      }),
    );
  });

  it('marks an explicit session active even before any climb is queued', () => {
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        isSessionActive: true,
      }),
    );
  });

  it('drives widget navigation through the party path in a normal build', () => {
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({ isSessionActive: true, isPartySession: true }),
    );
  });

  // Screenshot builds run on a simulator, whose sandbox APNs token prod
  // rejects and deletes, so every party-authorised widget tap would 401.
  it('keeps a screenshot build off the party path even inside a session', () => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    try {
      renderBridge();

      expect(widget.useLiveActivity).toHaveBeenCalledWith(
        expect.objectContaining({ isSessionActive: true, isPartySession: false }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// #5099 — the Android foreground-service notification renders its thumbnail from
// the queue head, which can belong to another board (a climb carried over from a
// board switch, or a party peer's). Rendered against the selected board's
// placements it matches no holds and comes out as bare board art.
describe('LiveActivityBridge notification thumbnail board', () => {
  function boardClimbItem(boardType: string, layoutId: number): ClimbQueueItem {
    return {
      uuid: 'queue-cross-board',
      climb: { uuid: 'climb-cross-board', frames: 'p1145r15', boardType, layoutId, angle: 30 },
    } as unknown as ClimbQueueItem;
  }

  beforeEach(() => {
    queue.sessionId = 'session-1';
    climbRender.useNativeClimbRender.mockClear();
  });

  it('renders a Homewall queue head on the Homewall, not on the selected 12x12', () => {
    const item = boardClimbItem('kilter', 8);
    queue.state = { serverSequence: 4, queue: [item], currentClimbQueueItem: item };
    renderBridge();

    expect(climbRender.useNativeClimbRender).toHaveBeenCalledWith(
      expect.objectContaining({ boardName: 'kilter', layoutId: 8 }),
    );
  });

  it('keeps the selected board for a climb that carries no board of its own', () => {
    const item = makeItem(0);
    queue.state = { serverSequence: 4, queue: [item], currentClimbQueueItem: item };
    renderBridge();

    expect(climbRender.useNativeClimbRender).toHaveBeenCalledWith(
      expect.objectContaining({ boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' }),
    );
  });
});

describe('LiveActivityBridge on a wall with no LED light kit', () => {
  it('keeps the lock screen dark and Prev/Next hidden under a virtual hold', () => {
    // The lock-screen bulb and both native iOS intents act by writing the radio.
    // A hold with no radio behind it must not light them or arm widget
    // navigation — which is exactly why the bridge reads the BLE-only value and
    // no Swift change was needed for this feature.
    boardState.ledless = true;
    boardState.boardConnection = 'disconnected';
    boardState.inAppBoardConnection = 'connectedByMe';
    renderBridge();

    expect(widget.useLiveActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        boardConnection: 'disconnected',
        widgetNavigationAllowed: false,
      }),
    );
  });
});

describe('mirror controls', () => {
  beforeEach(() => {
    queue.sessionId = 'session-1';
    queue.state.queue = [makeItem(0)];
    queue.state.currentClimbQueueItem = queue.state.queue[0];
    boardState.boardConnection = 'connectedByMe';
    boardState.inAppBoardConnection = 'connectedByMe';
    boardState.ledless = false;
    queue.mirrorCurrentClimb.mockClear();
    queue.dispatchWidgetMirror.mockClear();
    queue.dispatchWidgetMirror.mockResolvedValue(true);
    widget.acknowledgeMirror.mockClear();
    widget.acknowledgeMirrorRequest.mockClear();
    queue.mirrorCurrentClimb.mockResolvedValue(true);
    widget.pendingMirror.mockResolvedValue(null);
  });
  const tap = { kind: 'request', sessionId: 'session-1', queueItemUuid: 'queue-item-0', mirrored: true } as const;
  const receipt = { ...tap, kind: 'confirmed', sequence: 5, stateHash: 'hash' } as const;

  it('routes a supported Android mirror tap through the shared mutation', async () => {
    render(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.(tap);
    });
    expect(queue.mirrorCurrentClimb).toHaveBeenCalledWith(true, 'queue-item-0');
    expect(widget.acknowledgeMirrorRequest).toHaveBeenCalledWith('session-1');
  });
  it('keeps a parked tap alive while the board link is still coming back', async () => {
    // A cold launch replays the tap before Bluetooth reconnects. Acknowledging
    // it there would lose it, so it stays parked for the next handover.
    boardState.boardConnection = 'disconnected';
    render(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.(tap);
    });
    expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
    expect(widget.acknowledgeMirrorRequest).not.toHaveBeenCalled();
  });
  it('keeps a parked tap alive when the replayed mutation fails', async () => {
    queue.mirrorCurrentClimb.mockResolvedValue(false);
    render(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.(tap);
    });
    expect(queue.mirrorCurrentClimb).toHaveBeenCalledWith(true, 'queue-item-0');
    expect(widget.acknowledgeMirrorRequest).not.toHaveBeenCalled();
  });
  it('retires a parked tap once the queue has moved past its slot', async () => {
    render(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.({ ...tap, queueItemUuid: 'old-slot' });
    });
    expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
    expect(widget.acknowledgeMirrorRequest).toHaveBeenCalledWith('session-1');
  });
  it.each(['heldByPeer', 'disconnected'] as const)('drops a tap after ownership changes to %s', async (connection) => {
    boardState.boardConnection = connection;
    render(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.(tap);
    });
    expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
  });
  it('drops unsupported, stale-item and stale-session taps', async () => {
    const view = renderBridge();
    await act(async () => {
      widget.mirrorListener?.(tap);
    });
    view.rerender(<LiveActivityBridge boardName="tension" layoutId={1} sizeId={1} setIds="1" />);
    await act(async () => {
      widget.mirrorListener?.({ ...tap, sessionId: 'old-session' });
      widget.mirrorListener?.({ ...tap, queueItemUuid: 'old-slot' });
    });
    expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
  });
  it('replays an iOS receipt without sending a second mirror mutation', async () => {
    widget.pendingMirror.mockResolvedValue(receipt);
    await act(async () => {
      renderBridge();
    });
    expect(queue.dispatchWidgetMirror).toHaveBeenCalledWith(receipt);
    expect(widget.acknowledgeMirror).toHaveBeenCalledWith('session-1', 5);
    expect(queue.mirrorCurrentClimb).not.toHaveBeenCalled();
  });
  it('retains a receipt when reconciliation is not ready', async () => {
    queue.dispatchWidgetMirror.mockResolvedValue(false);
    widget.pendingMirror.mockResolvedValue(receipt);
    await act(async () => {
      renderBridge();
    });
    expect(widget.acknowledgeMirror).not.toHaveBeenCalled();
  });
});
