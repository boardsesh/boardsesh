// Whether the check of how videos end may go on, and how it goes on with the app in the background. In front it
// always may. Behind only while the system keeps the app running for the check (`modules/background-work`),
// which it does for a check that starts right after a tap (`keep-scan-running.ts`). Without that, leaving the app stops
// the check, as it always did. The climber starts it again when they are back, and an import goes on by itself.

import { AppState, Platform } from 'react-native';
import { scanWork } from '../background-work/shared-work';

export type AwayIO = {
  /** On the screen, or under the phone's own sheet. */
  isActive: () => boolean;
  /** In another app or locked. iOS can use another processor there (`PoseCompute.swift`). */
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

/** Android can still refuse a pending scan. Keep reading while it decides, but don't promise background work yet. */
export const canLeaveScan = () => scanWork.isOnCard() || (Platform.OS === 'ios' && scanWork.isBeginning());

export const phoneAway: AwayIO = {
  isActive: () => AppState.currentState === 'active',
  isBackground: () => AppState.currentState === 'background',
  // The check's own place on the shared card, not posting's. A request on its way counts too: the system answers it
  // after the climber may have left, and a no then stops the check as before (`stopWhenAway` hears it).
  isKeptRunning: () => scanWork.isOnCard() || scanWork.isBeginning(),
  subscribe: (listener) => {
    const stopHearingApp = hearApp(listener);
    const stopHearingWork = scanWork.onCardChange(() => listener());
    return () => {
      stopHearingApp();
      stopHearingWork();
    };
  },
};

/** `appState` is the state a change said, which wins over what was read before it. */
export const mayScan = (io: AwayIO = phoneAway, appState?: string): boolean =>
  (appState === undefined ? io.isActive() : appState === 'active') || io.isKeptRunning();

/** Calls `stop` whenever the check may no longer go on. Returns the way to stop listening. */
export const stopWhenAway = (stop: () => void, io: AwayIO = phoneAway): (() => void) =>
  io.subscribe((appState) => {
    if (!mayScan(io, appState)) {
      stop();
    }
  });

/** How long a read that native stopped waits to hear the app's move itself: the two come over separate ways. */
export const MOVED_WAIT_MS = 1000;

/**
 * The native side picks the processor for a video when its read starts, and is the one that knows: a read that
 * started in front and is still going when the app goes to the background is stopped there and comes back as
 * `'moved'` (`PoseCompute.swift`). It is read again from the start, on the processor for the background, only when
 * this heard the app change state during that read and the check may go on. So it can't go round again without the
 * app moving again. Otherwise `'moved'` is the answer, and the check pauses as for any interruption. Undefined when
 * the run was stopped meanwhile.
 */
export async function readOnOneDevice<Reading>(
  read: (signal: AbortSignal) => Promise<Reading | 'moved'>,
  signal: AbortSignal,
  io: AwayIO = phoneAway,
): Promise<Reading | 'moved' | undefined> {
  for (;;) {
    if (signal.aborted) {
      return undefined;
    }
    let lastSaid: string | undefined;
    let heardIt = () => {};
    const stopHearing = io.subscribe((appState) => {
      if (appState !== undefined) {
        lastSaid = appState;
        heardIt();
      }
    });
    let reading: Reading | 'moved';
    try {
      reading = await read(signal);
      if (reading === 'moved' && lastSaid === undefined && !signal.aborted) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, MOVED_WAIT_MS);
          heardIt = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    } finally {
      stopHearing();
    }
    if (signal.aborted) {
      return undefined;
    }
    if (reading !== 'moved' || lastSaid === undefined || !mayScan(io, lastSaid)) {
      return reading;
    }
  }
}
