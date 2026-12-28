import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppRegistry, Platform } from 'react-native';

// Keeps the app running in the background for work the climber started, with a card or notification from the system
// that shows how far it is. iOS 26 and later: a continued processing task, whose card the climber can stop. Android 14
// and later: a user-initiated data transfer job, with a notification and a line in the task manager. In a browser,
// below iOS 26 or Android 14, and in a binary from before this module, everything here says no and does nothing.

type BackgroundWorkNative = {
  isAvailable(): boolean;
  canUseGpu(): boolean;
  isRunning(): boolean;
  /** The task's number once the system has handed it over, 0 when it was refused or not handed over in time. */
  begin(title: string, subtitle: string): Promise<number>;
  update(fraction: number, title: string | null, subtitle: string | null): void;
  end(succeeded: boolean): void;
  addListener(event: 'onExpired', listener: (expired: { id: number }) => void): { remove(): void };
};

export type WorkWords = { title: string; subtitle: string };

/** The headless task that keeps JavaScript's timers going on Android while a job runs (`JsTimers.kt`). */
const TIMERS_TASK = 'BoardseshBackgroundWork';

function findNative(): BackgroundWorkNative | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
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

/** The task that keeps the app running, by the number the system side gave it. Null while none runs. */
let currentTask: number | null = null;
/** What the app saw last. The listeners hear every change of it. */
let running = false;
const runningListeners = new Set<() => void>();
const expiredListeners = new Set<() => void>();
/**
 * The tasks the system said are stopped, by number. It can stop one on a queue of its own right after the handover,
 * so that this comes before `begin` has the number. Numbers only go up: smaller ones are dropped as larger ones come.
 */
const stoppedTasks = new Set<number>();
/** The headless tasks that wait for the job to be over. The native side releases them as well. */
const timersHeld = new Set<() => void>();

const setRunning = (task: number | null) => {
  currentTask = task;
  if (task === null) {
    timersHeld.forEach((release) => release());
    timersHeld.clear();
  }
  const now = task !== null;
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

// Android's timers stop with the app in the background unless a headless task runs. The native side starts this one
// when the system starts the job and finishes it when the job ends; here it only waits.
if (native && Platform.OS === 'android') {
  AppRegistry.registerHeadlessTask(
    TIMERS_TASK,
    () => () =>
      new Promise<void>((release) => {
        timersHeld.add(release);
      }),
  );
}

native?.addListener('onExpired', ({ id }) => {
  stoppedTasks.add(id);
  // An old task that ended late says nothing about the one that runs now.
  if (id !== currentTask) {
    return;
  }
  setRunning(null);
  expiredListeners.forEach((listener) => listener());
});

/** This phone can keep the app running for work the climber started. */
export const isAvailable = (): boolean => ask((module) => module.isAvailable(), false);

/** The work that runs now may use the GPU in the background, for a video cut. iOS only; false while nothing runs. */
export const canUseGpu = (): boolean => running && ask((module) => module.canUseGpu(), false);

/**
 * An on-phone video cut goes on in the background while this work runs. iOS stops a cut that has no GPU there. Android
 * has no such rule: media3 cuts on a thread of its own, with the application's context and an offscreen surface, so
 * it goes on for as long as the process does, and the job keeps the process. False while nothing runs.
 */
export const keepsCutGoing = (): boolean => running && (Platform.OS === 'android' || canUseGpu());

/** The app is kept running right now. */
export const isRunning = (): boolean => running;

/**
 * Asks to keep the app running, from the climber's tap, with the app in front. True only once the system has handed
 * the task over or started the job; false when it says no, can't, doesn't in time (two seconds on iOS, five on
 * Android), or stopped it already. While one runs it only takes the new words.
 */
export async function begin({ title, subtitle }: WorkWords): Promise<boolean> {
  if (!native || !isAvailable()) {
    return false;
  }
  try {
    const task = await native.begin(title, subtitle);
    const isBegun = typeof task === 'number' && task > 0 && !stoppedTasks.has(task);
    stoppedTasks.forEach((stopped) => stopped < task && stoppedTasks.delete(stopped));
    setRunning(isBegun ? task : null);
    return isBegun;
  } catch {
    setRunning(null);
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
    setRunning(null);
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
