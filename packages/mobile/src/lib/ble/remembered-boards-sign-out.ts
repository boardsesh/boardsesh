// Sign-out forgets every board this phone remembers.
//
// A hang-up keeps the board for 10 minutes (remembered-board-expiry.ts), and a
// link drop keeps it with no limit. Neither may outlive the account: on a phone
// handed to the next climber, their first bulb tap must open the board picker,
// not silently take the box the last account held.
//
// AuthProvider sits above BluetoothProvider, so it can't reach the hook's
// in-memory record directly. It calls `forgetRememberedBoardsOnSignOut`, which
// tells every mounted useBoardBluetooth (its in-memory record, its per-board
// handles and the iOS native pairing) and clears both stores itself, so a
// sign-out with no hook mounted still leaves nothing behind. The boxes this
// phone recognises by Bluetooth id (recognized-board-devices-store.ts) were
// bound by the same account, so they go too, and so does a box still waiting
// for its board (pending-board-recognition.ts): the next account's first bind
// must not name it. The gym the app last found this climber at goes as well
// (gym-arrival/arrival-store.ts), and so do the gyms it knows by their Wi-Fi
// (gym-arrival/gym-wifi-memory.ts) and the ones whose Wi-Fi they joined or hid
// on Home (guest-wifi/answered-wifi-rows.ts).

import { clearArrival } from '../gym-arrival/arrival-store';
import { forgetGymWifi } from '../gym-arrival/gym-wifi-memory';
import { forgetAnsweredWifiRows } from '../guest-wifi/answered-wifi-rows';
import { clearPendingBoardRecognition } from '../boards/pending-board-recognition';
import { clearStoredLastConnectedBoard } from './last-connected-board-store';
import { setStoredKnownBoardDevices } from './known-board-devices-store';
import { clearRecognizedBoardDevices } from './recognized-board-devices-store';

type SignOutListener = () => void;

const signOutListeners = new Set<SignOutListener>();

/** Called by useBoardBluetooth: forget its remembered boards when the account signs out. */
export function subscribeRememberedBoardsSignOut(listener: SignOutListener): () => void {
  signOutListeners.add(listener);
  return () => {
    signOutListeners.delete(listener);
  };
}

/** Called by AuthProvider's signed-out cleanup. Storage failures are swallowed: never a thrown sign-out. */
export async function forgetRememberedBoardsOnSignOut(): Promise<void> {
  clearPendingBoardRecognition();
  clearArrival();
  forgetGymWifi();
  forgetAnsweredWifiRows();
  for (const listener of Array.from(signOutListeners)) {
    try {
      listener();
    } catch {
      // One listener's failure must not keep the others, or the stores, remembered.
    }
  }
  await Promise.allSettled([
    clearStoredLastConnectedBoard(),
    setStoredKnownBoardDevices([]),
    clearRecognizedBoardDevices(),
  ]);
}
