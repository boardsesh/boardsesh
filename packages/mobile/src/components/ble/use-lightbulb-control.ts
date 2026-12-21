import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useOptionalQuantumBluetoothActions,
  useOptionalQuantumBluetoothState,
} from '../../providers/quantum-bluetooth-context';
import { useToast } from '../../providers/toast-provider';
import { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import {
  trackBoardConnectTapped,
  type AccessoryPlacement,
  type BoardConnectSurface,
  type BoardControlsSource,
} from '../../lib/analytics-board-connect';
import {
  derivePlayDrawerLightbulbPressAction,
  type BoardConnection,
  type PlayDrawerLightbulbPressAction,
} from '../play-drawer/lightbulb-control';
import { useBoardConnectionState } from './use-board-connection-state';
import { useCrewHolderUnconfirmed } from './use-crew-holder-unconfirmed';
import { useClimbBoardConnect } from '../../lib/boards/climb-board-connect-context';
import type { ClimbBoardModel } from '../../lib/boards/gym-board-for-climb';
import { drivesWithoutBluetooth } from '../../lib/boards/board-lighting';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useLightbulbLabels } from './use-lightbulb-labels';
import { holdBoardForComp, holdBoardForCompOnArrival, useCompBoardHold } from '../../lib/comps/comp-board-hold';

/** Which bulb was tapped, for Board Connect Tapped. */
export type LightbulbSurface = Extract<
  BoardConnectSurface,
  'play_drawer' | 'toolbar' | 'app_bar' | 'board_control_indicator' | 'first_connect_card' | 'header_pill'
>;

/**
 * Where a connect can start from: any bulb, plus the play view's Put on the
 * wall with no board connected (#6939), which isn't a bulb and never opens the
 * controls sheet.
 */
export type ConnectSurface = LightbulbSurface | Extract<BoardConnectSurface, 'put_on_wall' | 'move_to_board'>;

type UseLightbulbControlOptions = {
  /** Required so every bulb reports where a connect tap came from. */
  surface: LightbulbSurface;
  /** The accessory platter's placement, for a bulb on the platter; omitted elsewhere. */
  placement?: AccessoryPlacement;
  /**
   * Opens the BLE controls sheet (Re-light / Turn off all lights / Disconnect).
   * Wired to the returned `onLongPress` so every lightbulb shares one gesture
   * vocabulary: the adapter resolves short press, and long press (when connected)
   * opens the labelled controls. Explicit-slot controllers also open controls on short press. Omit on surfaces with no long-press affordance.
   */
  onOpenControls?: (source: BoardControlsSource) => void;
  /**
   * Put the climb this surface is displaying onto the wall a session peer is
   * driving, by making it the session's current climb. The holder's auto-sender
   * writes whatever is current (see the peer-held wall LED link in
   * `queue-provider`), so this lights the climb over THEIR Bluetooth link
   * without this device touching BLE at all.
   *
   * Supplied only by surfaces that have a displayed climb to relay (PlayDrawer).
   * Omitted on the toolbar and app-bar bulbs, which have none.
   */
  onRelayToHolder?: () => void;
  /**
   * Whether `onRelayToHolder` would actually put something on the wall right
   * now. Passed EXPLICITLY rather than inferred from `onRelayToHolder != null`:
   * PlayDrawer's handler is a stable callback that is always non-null, so
   * inferring made `canRelay` permanently true there and the press action
   * claimed 'relay' for taps that could only early-return (claude-review, #5123).
   * Defaults to "yes if a handler was supplied" for surfaces with no such state.
   */
  canRelay?: boolean;
};

export type LightbulbControl = {
  /** The BLE context, or null when no board is selected yet. Render nothing then. */
  bluetooth: ReturnType<typeof useOptionalBluetoothContext>;
  /**
   * Filled/lit visual: this device is driving the wall, or — in a session —
   * someone else is. Drives the bulb's fill + colour. See `deriveLightbulbLit`.
   */
  lit: boolean;
  /**
   * Whether THIS device holds the BLE link. Drives what a tap does (disconnect
   * vs connect/take-over) and therefore the accessibility label + selected
   * state — distinct from `lit`, which a peer can turn on.
   */
  localConnected: boolean;
  /** A connect/disconnect is in flight — the bulb pulses while pending. */
  pending: boolean;
  available: boolean;
  accessibilityLabel: string;
  drivingAccessibilityLabel: string;
  /**
   * Run the resolved press action: connect, disconnect, open explicit controls,
   * take/release a wall, or relay the displayed climb through its holder.
   */
  onPress: () => void;
  /**
   * The connect `onPress` runs for a `'connect'` press action, on its own and
   * awaitable: logs Board Connect Tapped, arms the undo toast, and relights the
   * remembered board (or opens the picker when none is remembered). Resolves
   * with whether the link came up; false with no board selected, and false
   * without starting anything unless `pressAction` is `'connect'` (a connect in
   * flight, a peer holding the wall, a wall with no lights). Pass `surface`
   * when a connect starts from a different control than this hook's own (the
   * play drawer's bulb shown as the connect-step pill). The connect-step card
   * awaits it to know when to offer "Try again", so the card, the pill and
   * every bulb share this one connect path.
   *
   * When the current climb is on another board at this gym (a MoonBoard climb
   * with the Kilter selected), the connect moves to that board first and
   * connects there (#7001). Pass `climb` when the caller has just made it
   * current, since the queue may not have caught up yet.
   */
  connect: (surface?: ConnectSurface, climb?: ClimbBoardModel | null) => Promise<boolean>;
  /**
   * Put on {board} (#7076): the climb is on another board at this gym. Moves
   * there (a crew session moves too) and connects to that board, whatever this
   * phone is linked to now: the switch tears the old link down. Resolves with
   * whether the new link came up; false without a move, while a connect is in
   * flight, or for a board with no lights (the move still happens).
   */
  moveToClimbBoard: (surface?: ConnectSurface, climb?: ClimbBoardModel | null) => Promise<boolean>;
  /**
   * What a tap will actually do, resolved from the same ladder `onPress` runs.
   * Exposed so each bulb can LABEL itself honestly: before this, all three
   * surfaces derived "Connect to board" from `localConnected` alone, so in the
   * peer-held state the label promised a connect that the tap no longer does.
   */
  pressAction: PlayDrawerLightbulbPressAction;
  /**
   * A session peer holds the board: presence's authoritative holder, or, while
   * presence has confirmed no holder yet, the session member it says lit the
   * wall under an hour ago (`deriveCrewHolderUnconfirmed`). Exposed alongside
   * `pressAction` because `'noop'` is ambiguous on its own — it also covers "no
   * board selected" and "a connect is in flight" — and only this pairing tells a
   * label the difference between "nothing to do" and "someone else is driving".
   */
  holderIsAuthoritative: boolean;
  /**
   * Long-press: opens the BLE controls sheet when this device holds the link.
   * No-op when disconnected (short press connects) or when no `onOpenControls`
   * was supplied. Also available while this phone drives a spray wall over LAN.
   */
  onLongPress: () => void;
  /**
   * The active board is driven without Bluetooth: no LED light kit, or lit by a
   * wall device (`drivesWithoutBluetooth`).
   */
  ledless: boolean;
  /** This device holds the wall with no Bluetooth link. */
  wallHeldLocally: boolean;
  /**
   * Who holds the board as the in-app surfaces see it
   * (`BoardConnectionState.inAppBoardConnection`), for a bulb that asks
   * whether this phone drives the wall (`phoneDrivesTheWall`).
   */
  inAppBoardConnection: BoardConnection;
};

/**
 * Shared connect/disconnect behaviour and lit state for every lightbulb: the iOS
 * glass toolbar FAB, the Android app-bar action, and the play-drawer action bar.
 * Keeping all three on one hook means they light and toggle identically — the
 * toolbar bulb now reflects a session peer driving the wall, not just this
 * device, and there's a single connect/disconnect code path.
 *
 * Reads are non-throwing where the caller might render before a provider mounts
 * (`useOptionalBluetoothContext`, the raw board-presence context); the session
 * controls and board-presence controls are always present under the tab tree.
 */
export function useLightbulbControl(options: UseLightbulbControlOptions): LightbulbControl {
  const { surface, placement, onOpenControls, onRelayToHolder, canRelay = onRelayToHolder != null } = options;
  const quantumActions = useOptionalQuantumBluetoothActions();
  const quantumState = useOptionalQuantumBluetoothState();
  const quantumDriving = quantumState?.drivingSlot != null;
  const { showToast } = useToast();
  const { t } = useTranslation('common');
  // Ownership/lit derivation is shared with the Live Activity bridge via this
  // hook so the in-app bulb and the lock-screen bulb can never disagree.
  const {
    bluetooth,
    lit,
    localConnected,
    pending,
    isQuantum,
    quantumDriverStatus,
    controlAvailable,
    ledless,
    wallHeldLocally,
    inAppBoardConnection,
    holderIsAuthoritative: holderConfirmed,
  } = useBoardConnectionState();
  // A crewmate's board that presence hasn't confirmed yet reads as theirs: a
  // tap relays and never connects, so it can't both move the crew's climb and
  // open the picker (#7017 QA). Its owner confirms it, or lets it go in 10 s.
  const crewHolderUnconfirmed = useCrewHolderUnconfirmed({
    localConnected,
    holderIsAuthoritative: holderConfirmed,
    lastLocalHolderUserId: bluetooth?.lastLocalHolderUserId ?? null,
  });
  const holderIsAuthoritative = holderConfirmed || crewHolderUnconfirmed;
  const climbBoardConnect = useClimbBoardConnect();
  // A comp holds the active board for this climber (slice 7 of #8916).
  const compHold = useCompBoardHold();

  const quantumPeer = quantumDriverStatus === 'peer';
  const quantumCanConnect = quantumDriverStatus === 'available';
  const pressAction = useMemo((): PlayDrawerLightbulbPressAction => {
    if (isQuantum) {
      if (!controlAvailable || pending || !quantumCanConnect) {
        return 'noop';
      }
      if (!localConnected) {
        return 'connect';
      }
      if (quantumState?.selectedSlot != null) {
        return 'disconnect';
      }
      return 'openControls';
    }
    return derivePlayDrawerLightbulbPressAction({
      hasBluetooth: bluetooth != null,
      isBluetoothConnected: bluetooth?.isConnected ?? false,
      isBluetoothLoading: bluetooth?.loading ?? false,
      ledless,
      wallDevice: bluetooth?.wallDevice ?? false,
      wallHeld: wallHeldLocally,
      holderIsAuthoritative,
      canRelay,
    });
  }, [
    bluetooth,
    holderIsAuthoritative,
    canRelay,
    ledless,
    wallHeldLocally,
    isQuantum,
    quantumCanConnect,
    controlAvailable,
    pending,
    localConnected,
    quantumState?.selectedSlot,
  ]);

  const labels = useLightbulbLabels(pressAction, holderIsAuthoritative);

  // Bluetooth Connection Success / Failed record the outcome a few hundred ms
  // later. The tap itself is tracked too (#5654): a tap that dies at a denied
  // permission or a radio that's off never reaches either outcome event, so
  // without it "tapped connect" couldn't be told apart from "never tried".
  // The connect after a move to another board at this gym (#7001, #7076).
  const connectAfterMove = useCallback(
    async (board: UserBoard, surfaceOverride?: ConnectSurface): Promise<boolean> => {
      if (!bluetooth) {
        return false;
      }
      // A wall with no light kit, or one a wall device lights from the board
      // feed, has no radio to scan for. Stop at the move: on the new board the
      // bulb re-derives to taking the wall, the same tap a ledless board offers
      // everywhere else. Taking it here would bind the wall still in these
      // props, the board just left.
      // Put on {board} onto a board a comp holds: the move stands, the connect waits for its answer.
      if (drivesWithoutBluetooth(board) || (await holdBoardForCompOnArrival(board.uuid))) {
        return false;
      }
      trackBoardConnectTapped({
        surface: surfaceOverride ?? surface,
        placement,
        boardName: board.boardType,
        reconnect: bluetooth.hasRememberedDeviceForBoard(board),
        boardUuid: board.uuid,
      });
      return bluetooth.connectAfterBoardSwitch(board);
    },
    [bluetooth, surface, placement],
  );

  const connect = useCallback(
    async (surfaceOverride?: ConnectSurface, climb?: ClimbBoardModel | null): Promise<boolean> => {
      // The same gate onPress applies, so a caller that skips its own check
      // can't open a second link while one is pending or a peer holds the wall.
      if (isQuantum) {
        if (!quantumActions || !quantumCanConnect || !controlAvailable || pending || localConnected) {
          return false;
        }
        if (holdBoardForComp()) {
          return false;
        }
        const connected = await quantumActions.connect();
        if (connected) {
          onOpenControls?.({ surface, placement });
        }
        return connected;
      }
      if (!bluetooth || pressAction !== 'connect') {
        return false;
      }
      // The climb decides which board to connect to, not the board that happens
      // to be selected. Connecting to the selected board would scan for the
      // wrong family: a Kilter scan never lists the MoonBoard the climb needs.
      const move = climbBoardConnect ? await climbBoardConnect.moveToClimbBoard(climb) : null;
      if (move?.kind === 'failed') {
        return false;
      }
      if (move?.kind === 'switched') {
        return connectAfterMove(move.board, surfaceOverride);
      }
      if (holdBoardForComp()) {
        return false;
      }
      const reconnectSerial = bluetooth.reconnectSerialForCurrentBoard ?? undefined;
      const reconnectDeviceId = bluetooth.reconnectDeviceIdForCurrentBoard ?? undefined;
      trackBoardConnectTapped({
        surface: surfaceOverride ?? surface,
        placement,
        boardName: bluetooth.boardName,
        reconnect: reconnectSerial !== undefined || reconnectDeviceId !== undefined,
      });
      bluetooth.armUndoWallChangeToast();
      // Reconnect straight to the same board — by serial (Aurora) or device id
      // (MoonBoard). With neither remembered, the adapter opens the picker.
      return bluetooth.connect(undefined, undefined, reconnectSerial, reconnectDeviceId);
    },
    [
      bluetooth,
      pressAction,
      surface,
      placement,
      climbBoardConnect,
      connectAfterMove,
      isQuantum,
      quantumActions,
      quantumCanConnect,
      controlAvailable,
      pending,
      localConnected,
      onOpenControls,
    ],
  );

  const moveToClimbBoard = useCallback(
    async (surfaceOverride?: ConnectSurface, climb?: ClimbBoardModel | null): Promise<boolean> => {
      // Unlike `connect`, a live link doesn't stop this: the move tears it down.
      // A connect already in flight does, so two can't race for the radio.
      if (!bluetooth || !climbBoardConnect || bluetooth.loading) {
        return false;
      }
      const move = await climbBoardConnect.moveToClimbBoard(climb);
      if (move.kind !== 'switched') {
        return false;
      }
      return connectAfterMove(move.board, surfaceOverride);
    },
    [bluetooth, climbBoardConnect, connectAfterMove],
  );

  const onPress = useCallback(() => {
    if (isQuantum) {
      if (quantumPeer) {
        showToast(t('lightControl.quantum.sessionDriver'));
        return;
      }
      if (!quantumActions || !quantumCanConnect || pending || !controlAvailable) {
        return;
      }
      // A driving tap stops this layer; a later tap disconnects. A connected
      // idle link asks for its free color before any drive can start.
      if (localConnected) {
        if (quantumDriving) {
          void quantumActions.stopDriving().catch(() => {});
        } else if (quantumState?.selectedSlot != null) {
          void quantumActions.disconnect();
        } else {
          onOpenControls?.({ surface, placement });
        }
      } else if (!holdBoardForComp()) {
        void quantumActions
          .connect()
          .then((connected) => {
            if (!connected) {
              showToast(t('bluetooth.connectFailed'), 'error');
            } else {
              onOpenControls?.({ surface, placement });
            }
          })
          .catch(() => showToast(t('bluetooth.connectFailed'), 'error'));
      }
      return;
    }
    if (!bluetooth) {
      return;
    }
    if (pressAction === 'noop') {
      return;
    }

    if (pressAction === 'disconnect') {
      void bluetooth.disconnect();
      return;
    }

    // A wall with no lights: no radio to connect to, and nothing to undo — the
    // first take has no previous wall state to restore, so the undo toast stays
    // unarmed. Taking the wall reports the current climb to everyone watching
    // the board feed and to the gym screen.
    //
    // No haptic here. `takeVirtualWall` / `releaseVirtualWall` fire their own
    // `hapticLight` alongside the toast, so buzzing here too would stutter every
    // tap. Same reason WallScrubber and WallEmptyState call them bare.
    // Taking the wall or relaying a climb reaches for the board like a connect does.
    if ((pressAction === 'takeWall' || pressAction === 'relay') && holdBoardForComp()) {
      return;
    }
    if (pressAction === 'takeWall') {
      bluetooth.takeVirtualWall();
      return;
    }

    if (pressAction === 'releaseWall') {
      bluetooth.releaseVirtualWall();
      return;
    }

    // A peer is driving: light the climb through their link instead of opening
    // a second one the board will not accept. No BLE is touched here.
    if (pressAction === 'relay') {
      onRelayToHolder?.();
      return;
    }

    // connect — relight the remembered board for the current config. The board
    // auto-pushes the displayed climb on connect, which reports to board presence
    // and makes this device the holder; on disconnect the bluetooth provider
    // fires the release itself, so we don't report here.
    void connect();
  }, [
    bluetooth,
    pressAction,
    onRelayToHolder,
    connect,
    isQuantum,
    quantumPeer,
    quantumDriving,
    quantumState?.selectedSlot,
    quantumCanConnect,
    quantumActions,
    pending,
    controlAvailable,
    localConnected,
    onOpenControls,
    surface,
    placement,
    showToast,
    t,
  ]);

  const onLongPress = useCallback(() => {
    // Long-press is a power-user shortcut into the controls sheet; only meaningful
    // while THIS device holds the link (the sheet self-guards too). Disconnected,
    // long-press does nothing — short press connects.
    if (!localConnected && !(bluetooth?.boardName === 'spray' && bluetooth.canDriveWall)) {
      return;
    }
    onOpenControls?.({ surface, placement });
  }, [localConnected, bluetooth, onOpenControls, surface, placement]);

  let accessibilityLabel = labels.accessibilityLabel;
  if (compHold && (pressAction === 'connect' || pressAction === 'takeWall' || pressAction === 'relay')) {
    accessibilityLabel = t('session:playView.wallControl.compOnBoard');
  } else if (quantumPeer) {
    accessibilityLabel = t('lightControl.quantum.sessionDriver');
  } else if (quantumDriving) {
    accessibilityLabel = t('settings:ble.barControl.stopDrivingLabel');
  }

  return {
    bluetooth,
    lit,
    localConnected,
    pending,
    available: controlAvailable,
    ...labels,
    accessibilityLabel,
    onPress,
    connect,
    moveToClimbBoard,
    onLongPress,
    ledless,
    wallHeldLocally,
    pressAction,
    holderIsAuthoritative,
    inAppBoardConnection,
  };
}
