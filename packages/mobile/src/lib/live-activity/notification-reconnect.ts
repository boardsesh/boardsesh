import type { useOptionalBluetoothContext } from '../../providers/bluetooth-provider';
import { trackBoardConnectTapped } from '../analytics-board-connect';
import { holdBoardForComp } from '../comps/comp-board-hold';

type ReconnectLink = Pick<
  NonNullable<ReturnType<typeof useOptionalBluetoothContext>>,
  | 'boardName'
  | 'reconnectSerialForCurrentBoard'
  | 'reconnectDeviceIdForCurrentBoard'
  | 'armUndoWallChangeToast'
  | 'connect'
>;

/**
 * The Android notification bulb's reconnect: connect to the last board, taking
 * it back from a peer (Aurora is last-connection-wins). The auto-sender then
 * re-lights the current climb on connect.
 *
 * A comp holding the board (slice 7 of #8916) stops it here: no connect, and
 * the Comp sheet once the app is open. iOS's Lock Screen reconnect
 * (`ReconnectBoardIntent`) connects in Swift before any of this runs; the comp
 * runtime lets go of that link once the app's JavaScript sees it.
 */
export function reconnectFromNotification(link: ReconnectLink): void {
  if (holdBoardForComp()) {
    return;
  }
  // Bluetooth Connection Success / Failed record the outcome a few hundred
  // ms later. The tap is tracked too, like every other connect control
  // (#5654): one that dies at a blocked permission or a radio that's off
  // never reaches either outcome event.
  const reconnectSerial = link.reconnectSerialForCurrentBoard ?? undefined;
  const reconnectDeviceId = link.reconnectDeviceIdForCurrentBoard ?? undefined;
  trackBoardConnectTapped({
    surface: 'notification',
    boardName: link.boardName,
    reconnect: reconnectSerial !== undefined || reconnectDeviceId !== undefined,
  });
  link.armUndoWallChangeToast();
  // By serial (Aurora) or device id (MoonBoard); neither → adapter picker.
  void link.connect(undefined, undefined, reconnectSerial, reconnectDeviceId);
}
