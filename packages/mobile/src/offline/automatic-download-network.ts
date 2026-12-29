import type { NetInfoState } from '@react-native-community/netinfo';
import { useSyncExternalStore } from 'react';
import { isMetered } from '../lib/connectivity/metered';
import { getUserStartedDownloads, subscribeSettings } from '../settings';
import { isUserStartedTrigger } from './download-keep-awake';
import { type DownloadRequest, getDownloadRequest, getDownloadRequests } from './download-lifecycle';

// Only a positive unmetered reading admits a new automatic catalogue. Manual
// downloads, outbox delivery and incremental sync keep their usual policies.
let unmetered = false;
let deferredWithoutRequest = false;
const listeners = new Set<() => void>();
const wakes = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateDownloadNetwork(state: NetInfoState | null): void {
  const available =
    state !== null &&
    state.isConnected === true &&
    !!state.type &&
    !isMetered({ type: state.type, details: state.details ?? null });
  if (unmetered !== available) {
    unmetered = available;
    for (const listener of listeners) {
      listener();
    }
  }
  if (unmetered || state === null) {
    deferredWithoutRequest = false;
  }
}

function needsUnmeteredNetwork(scopeKey: string, request?: DownloadRequest): boolean {
  // An unnamed new request is a tap. Recovered requests may have lost their
  // attribution, and a later tap keeps the original automatic request ID.
  const recoveredUnknown = request?.origin === 'recovered' && request.trigger === 'unknown';
  if (request && !recoveredUnknown && isUserStartedTrigger(request.trigger)) {
    return false;
  }
  return !getUserStartedDownloads().includes(scopeKey);
}

export function shouldDeferDownload(scopeKey: string): boolean {
  if (unmetered) {
    return false;
  }
  const request = getDownloadRequest(scopeKey);
  const defer = needsUnmeteredNetwork(scopeKey, request);
  // Reconciliation is best effort. Remember a real deferral even if it timed
  // out before recreating the request. A scheduler wake re-reads the account.
  if (defer && !request) {
    deferredWithoutRequest = true;
  }
  return defer;
}

/** No disconnect edge is guaranteed when a phone switches from cellular to Wi-Fi. */
export function onAutomaticDownloadReady(wake: () => void): () => void {
  wakes.add(wake);
  const stopNetwork = subscribe(() => {
    if (
      unmetered &&
      (deferredWithoutRequest ||
        getDownloadRequests().some((request) => needsUnmeteredNetwork(request.scopeKey, request)))
    ) {
      wake();
    }
  });
  return () => {
    wakes.delete(wake);
    stopNetwork();
  };
}

/** Asks the scheduler for a cycle now, where no app or network change will bring one. */
export function wakeDownloads(): void {
  wakes.forEach((wake) => wake());
}

export function isWaitingForWifi(scopeKey: string): boolean {
  return !unmetered && needsUnmeteredNetwork(scopeKey, getDownloadRequest(scopeKey));
}

/** Hears when `isWaitingForWifi` may have changed. */
export function subscribeWaitingForWifi(listener: () => void) {
  const stopNetwork = subscribe(listener);
  const stopSettings = subscribeSettings((change) => {
    if (change.kind === 'reset' || change.key === 'offlineUserStartedDownloads') {
      listener();
    }
  });
  return () => {
    stopNetwork();
    stopSettings();
  };
}

export function useWaitingForWifi(scopeKey: string | undefined): boolean {
  return useSyncExternalStore(subscribeWaitingForWifi, () => scopeKey !== undefined && isWaitingForWifi(scopeKey));
}
