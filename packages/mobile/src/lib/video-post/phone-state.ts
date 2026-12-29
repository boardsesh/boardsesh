import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { postingWork } from '../background-work/shared-work';
import { getConnectivitySnapshot, subscribeConnectivity } from '../connectivity/connectivity-store';
import { isMetered } from '../connectivity/metered';
import { postingPause } from './posting-pause';
import type { PhoneState } from './video-post';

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
      // Paused by the climber counts as away: everything stops where it is, and goes on as after coming back.
      front: AppState.currentState !== 'background' && !postingPause.isOn(),
      // Only while posting is on the shared card: a task that only checks videos never keeps uploads going.
      keptRunning: postingWork.isOnCard() && !postingPause.isOn(),
    };
    const isNews =
      told?.online !== now.online ||
      told.metered !== now.metered ||
      told.front !== now.front ||
      told.keptRunning !== now.keptRunning;
    if (isNews) {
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
  const stopKeptRunning = postingWork.onCardChange(tell);
  const stopPause = postingPause.subscribe(tell);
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
    stopKeptRunning();
    stopPause();
  };
}
