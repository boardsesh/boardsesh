import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

// Keeps the app running in the background for work the climber started, with a card from the system that shows how
// far it is and lets them stop it. iOS 26 and later only for now: on Android, in a browser, below iOS 26 and in a
// binary from before this module, everything here says no and does nothing. The API has nothing of iOS in it, so an
// Android version can come behind it.

type BackgroundWorkNative = {
  isAvailable(): boolean;
  canUseGpu(): boolean;
  isRunning(): boolean;
  begin(title: string, subtitle: string): Promise<boolean>;
  update(fraction: number, title: string | null, subtitle: string | null): void;
  end(succeeded: boolean): void;
  addListener(event: 'onExpired', listener: () => void): { remove(): void };
};

export type WorkWords = { title: string; subtitle: string };

function findNative(): BackgroundWorkNative | null {
  if (Platform.OS !== 'ios') {
    return null;
  }
  try {
    return requireOptionalNativeModule<BackgroundWorkNative>('BoardseshBackgroundWork');
  } catch {
    // No native side at all, as under a test runner.
    return null;
  }
}

const native = findNative();

/** What the app saw last. The listeners hear every change of it. */
let running = false;
const runningListeners = new Set<() => void>();
const expiredListeners = new Set<() => void>();

const setRunning = (now: boolean) => {
  if (now !== running) {
    running = now;
    runningListeners.forEach((listener) => listener());
  }
};

/** A broken bridge counts as no. */
function ask<Answer>(question: (module: BackgroundWorkNative) => Answer, otherwise: Answer): Answer {
  if (!native) {
    return otherwise;
  }
  try {
    return question(native);
  } catch {
    return otherwise;
  }
}

native?.addListener('onExpired', () => {
  setRunning(false);
  expiredListeners.forEach((listener) => listener());
});

/** This phone can keep the app running for work the climber started. */
export const isAvailable = (): boolean => ask((module) => module.isAvailable(), false);

/** The work that runs now may use the GPU in the background, for a video cut. False while nothing runs. */
export const canUseGpu = (): boolean => running && ask((module) => module.canUseGpu(), false);

/** The app is kept running right now. */
export const isRunning = (): boolean => running;

/**
 * Asks to keep the app running, from the climber's tap, with the app in front. False when the system says no, or
 * when it can't. While one runs it only takes the new words.
 */
export async function begin({ title, subtitle }: WorkWords): Promise<boolean> {
  if (!native || !isAvailable()) {
    return false;
  }
  try {
    const isBegun = await native.begin(title, subtitle);
    setRunning(isBegun);
    return isBegun;
  } catch {
    setRunning(false);
    return false;
  }
}

/** How far it is, from 0 to 1. The card never goes back, whatever this says. */
export function update({ fraction, title, subtitle }: { fraction: number } & Partial<WorkWords>): void {
  if (running) {
    ask((module) => module.update(fraction, title ?? null, subtitle ?? null), undefined);
  }
}

/** Done: the app is no longer kept running. Nothing that was posted is touched. */
export function end(succeeded: boolean): void {
  if (running) {
    ask((module) => module.end(succeeded), undefined);
    setRunning(false);
  }
}

/** The system stopped it, or the climber did in its card. The work itself goes on while the app is in front. */
export function onExpired(listener: () => void): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

/** Hears when `isRunning` changes. */
export function onRunningChange(listener: () => void): () => void {
  runningListeners.add(listener);
  return () => {
    runningListeners.delete(listener);
  };
}
