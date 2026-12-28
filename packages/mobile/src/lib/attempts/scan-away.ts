// Whether the check of how videos end may go on, and how it goes on with the app in the background. In front it
// always may. Behind only while the system keeps the app running (`modules/background-work`, iOS 26), which it does
// for a check the climber started (`keep-scan-running.ts`). Without that, leaving the app stops the check, as it
// always did, and the climber starts it again when they are back.

import { AppState, Platform } from 'react-native';
import { isRunning, onRunningChange } from '../../../modules/background-work/src/index';

export type AwayIO = {
  /** On the screen, or under the phone's own sheet. */
  isActive: () => boolean;
  /** In another app or locked. The native side reads on another processor there (`PoseCompute.swift`). */
  isBackground: () => boolean;
  /** The system keeps the app running. */
  isKeptRunning: () => boolean;
  /** Hears when any of them may have changed, with the app's new state when that is what changed. */
  subscribe: (listener: (appState?: string) => void) => () => void;
};

/** One listener on the app's state for everyone here, so each hears every change in the same order. */
const appListeners = new Set<(appState?: string) => void>();
let appSubscription: { remove: () => void } | null = null;

function hearApp(listener: (appState?: string) => void): () => void {
  appListeners.add(listener);
  appSubscription ??= AppState.addEventListener('change', (appState) =>
    [...appListeners].forEach((heard) => heard(appState)),
  );
  return () => {
    appListeners.delete(listener);
    if (appListeners.size === 0) {
      appSubscription?.remove();
      appSubscription = null;
    }
  };
}

export const phoneAway: AwayIO = {
  isActive: () => AppState.currentState === 'active',
  isBackground: () => AppState.currentState === 'background',
  // Only an iPhone checks endings. Android's posting job says nothing about them.
  isKeptRunning: () => isRunning() && Platform.OS === 'ios',
  subscribe: (listener) => {
    const stopHearingApp = hearApp(listener);
    const stopHearingWork = onRunningChange(() => listener());
    return () => {
      stopHearingApp();
      stopHearingWork();
    };
  },
};

/** `appState` is the state a change said, which wins over what was read before it. */
export const mayScan = (io: AwayIO = phoneAway, appState?: string): boolean =>
  (appState === undefined ? io.isActive() : appState === 'active') || io.isKeptRunning();

const isBehind = (io: AwayIO, appState?: string) =>
  appState === undefined ? io.isBackground() : appState === 'background';

/** Calls `stop` whenever the check may no longer go on. Returns the way to stop listening. */
export const stopWhenAway = (stop: () => void, io: AwayIO = phoneAway): (() => void) =>
  io.subscribe((appState) => {
    if (!mayScan(io, appState)) {
      stop();
    }
  });

/**
 * The native side picks the processor for a video when its read starts: Vision's own in front, the CPU or the Neural
 * Engine behind. A read that started out of the background and is still going when the app goes there is stopped and
 * read again from the start, so no video is read on two processors and no result mixes them. A read that started in
 * the background finishes where it started, also when the climber comes back. Undefined when the run was stopped
 * meanwhile, or the check may not go on.
 */
export async function readOnOneDevice<Reading>(
  read: (signal: AbortSignal) => Promise<Reading>,
  signal: AbortSignal,
  io: AwayIO = phoneAway,
): Promise<Reading | undefined> {
  for (;;) {
    if (signal.aborted) {
      return undefined;
    }
    if (io.isBackground()) {
      return read(signal);
    }
    const thisRead = new AbortController();
    const forward = () => thisRead.abort();
    signal.addEventListener('abort', forward, { once: true });
    let movedAway = false;
    let lastSaid: string | undefined;
    const stopHearing = io.subscribe((appState) => {
      lastSaid = appState ?? lastSaid;
      if (!movedAway && isBehind(io, appState)) {
        movedAway = true;
        thisRead.abort();
      }
    });
    try {
      const reading = await read(thisRead.signal);
      if (!movedAway) {
        return reading;
      }
    } finally {
      stopHearing();
      signal.removeEventListener('abort', forward);
    }
    if (!mayScan(io, lastSaid)) {
      return undefined;
    }
  }
}
