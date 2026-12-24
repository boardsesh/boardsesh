import { AppState } from 'react-native';
import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { getConnectivitySnapshot, subscribeConnectivity } from '../connectivity/connectivity-store';
import type { PhoneState } from './video-post';

/**
 * Mobile data, and on Android any other network the phone counts as costing money, such as a hotspot.
 * On an iPhone the library never says that about Wi-Fi, so a hotspot looks like any other Wi-Fi there.
 *
 * No network, and one that is not known yet, count too. While a phone changes from Wi-Fi to mobile data
 * it can be back online for a moment before it says over what, and nothing large may slip out then.
 */
const isMetered = ({ type, details }: Pick<NetInfoState, 'type' | 'details'>) =>
  type === 'cellular' ||
  type === 'none' ||
  type === 'unknown' ||
  (details !== null && 'isConnectionExpensive' in details && !!details.isConnectionExpensive);

/**
 * Tells what matters to an upload, and only when it changes. Silent until the phone has said which
 * network it is on: starting before that could spend mobile data nobody agreed to.
 */
export function watchPhone(listener: (phone: PhoneState) => void): () => void {
  let metered: boolean | null = null;
  let told: PhoneState | null = null;
  // The library answers while we are still subscribing when it knows the network already, and can
  // answer once more after we stopped. The listener hears neither.
  let isListening = false;
  let isStopped = false;
  const tell = () => {
    if (metered === null || !isListening) {
      return;
    }
    const now: PhoneState = {
      online: !getConnectivitySnapshot().effectiveOffline,
      metered,
      // An iPhone is "inactive" under a system sheet or a call. The app is still running then.
      front: AppState.currentState !== 'background',
    };
    if (told?.online !== now.online || told.metered !== now.metered || told.front !== now.front) {
      told = now;
      listener(now);
    }
  };
  const stopNetwork = NetInfo.addEventListener((network) => {
    metered = isMetered(network);
    tell();
  });
  const stopConnectivity = subscribeConnectivity(tell);
  const appState = AppState.addEventListener('change', tell);
  queueMicrotask(() => {
    isListening = !isStopped;
    tell();
  });
  return () => {
    isStopped = true;
    isListening = false;
    stopNetwork();
    stopConnectivity();
    appState.remove();
  };
}
