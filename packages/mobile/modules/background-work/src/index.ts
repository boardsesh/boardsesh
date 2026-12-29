import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppRegistry, Platform } from 'react-native';

// Keeps the app running in the background for work the climber started, with a card or notification from the system
// that shows how far it is. iOS 26 and later: a continued processing task for all work, whose card the climber can stop.
// Android: work that transfers runs under a user-initiated data transfer job, from Android 14 on and with a network.
// Work on the phone itself runs under a foreground service, on every version and without a network, for six hours a day
// in the background. With both at work both run, under one notification (`WorkLedger.kt`). In a browser, below iOS 26,
// for transfers below Android 14, and in a binary from before this module, everything here says no and does nothing.

/** The card as the native side takes it, always whole. iOS reads the title and subtitle and leaves the rest. */
type NativeCard = {
  title: string;
  subtitle: string;
  tapUrl: string | null;
  action: ActionKind | null;
  actionLabel: string | null;
  channel: string | null;
  needs: readonly WorkNeed[];
  totalBytes: number;
  sentBytes: number;
};

type NativeEvents = {
  onExpiring: (stop: { id: number; reason: ExpiredReason }) => void;
  onExpired: (stop: { id: number; reason: ExpiredReason }) => void;
  onAction: (tap: { id: number; action: ActionKind }) => void;
  /** Android only. Says nothing itself: `keepers` has the answer of this moment. */
  onKeepersChange: () => void;
};

type BackgroundWorkNative = {
  /** On Android: the transfer job. */
  isAvailable(): boolean;
  /** Android only: the foreground service. */
  isLocalAvailable?(): boolean;
  /** Android only: which of the job and the service run, and which are asked for, by the mode each is for. */
  keepers?(): { running: readonly string[]; starting: readonly string[] };
  /** Android only: asks again for a job or service that the work needs and that was refused or lost. */
  retry?(): void;
  canUseGpu(): boolean;
  isRunning(): boolean;
  /** The task's number once the system has handed it over, 0 when it was refused or not handed over in time. */
  begin(request: NativeCard): Promise<number>;
  update(fraction: number, change: NativeCard): void;
  end(succeeded: boolean): void;
  /** The listeners of `onExpiring` are done: the native side need not wait any longer. */
  flushed(id: number): void;
  /** Android only. */
  ensureDoneChannel?(name: string): void;
  addListener<Name extends keyof NativeEvents>(event: Name, listener: NativeEvents[Name]): { remove(): void };
};

export type WorkWords = { title: string; subtitle: string };

/** Bytes the work sends: all of it, null while that is not known yet, and how much is sent. Android only. */
export type Transfer = { total: number | null; sent: number };

/**
 * `transfer`: the work sends or fetches something. `local`: it runs on the phone itself and needs no network, such as
 * unpacking a catalogue, cutting a video or running a model. Android runs each its own way; iOS and browsers make no
 * difference between them.
 */
export type WorkMode = 'transfer' | 'local';

/**
 * What keeps the app running for work of one mode. `running`: it runs. `starting`: the system has not answered yet,
 * for five seconds at most. `none`: it was refused or lost, or no work runs.
 */
export type KeeperState = 'running' | 'starting' | 'none';

/** What local work is about: photos and videos, or anything else. Android has a kind of service for each. */
export type LocalKind = 'media' | 'data';

/** What all the work under the card needs together: one of them for each piece of work. */
export type WorkNeed = 'transfer' | LocalKind;

export type ActionKind = 'pause' | 'stop';

/** The button on Android's notification, with its words in the climber's language. */
export type WorkAction = { kind: ActionKind; label: string };

/**
 * Why the system no longer keeps the app running. `network` and `heat` come from Android only. iOS doesn't say why, so
 * a Stop in its card is `system` too. Android's own Stop, in the task manager, ends the app without a word.
 */
export type ExpiredReason = 'system' | 'heat' | 'network' | 'user';

/** What a tap on the card does. Android only: iOS opens the app from its card and has a Stop of its own there. */
export type CardTaps = {
  /** The deep link that a tap on the notification opens. Null opens the app where it was. */
  tapUrl?: string | null;
  /** One button. Tapping it only calls `onAction`: the work goes on until the app stops it. Null takes it away. */
  action?: WorkAction | null;
};

export type WorkRequest = WorkWords &
  CardTaps & {
    /** What Android's settings call this kind of notification: the same words for all work, not the task's own. */
    channel?: string;
    transfer?: Transfer;
    /** `['transfer']` when left out. */
    needs?: readonly WorkNeed[];
  };

/**
 * Android's channel for notices about work that is done or failed, for `expo-notifications` (`trigger: { channelId }`).
 * It exists once `ensureDoneChannel` was called.
 */
export const DONE_CHANNEL_ID = 'boardsesh_work_done';

/** The native side's word for a number of bytes nobody knows yet. */
const UNKNOWN_BYTES = -1;

/** The headless task that keeps JavaScript's timers going on Android while the work runs (`JsTimers.kt`). */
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
const expiringListeners = new Set<(reason: ExpiredReason) => void | Promise<void>>();
const expiredListeners = new Set<(reason: ExpiredReason) => void>();
const actionListeners = new Set<(action: ActionKind) => void>();
const keeperListeners = new Set<() => void>();
/** What the card says and does now. An update that leaves something out keeps it. */
let card: WorkWords & CardTaps & { needs: readonly WorkNeed[] } = { title: '', subtitle: '', needs: ['transfer'] };
/**
 * The tasks the system said are stopped, by number. It can stop one on a queue of its own right after the handover,
 * so that this comes before `begin` has the number. Numbers only go up: smaller ones are dropped as larger ones come.
 */
const stoppedTasks = new Set<number>();
/** The headless tasks that wait for the job to be over. The native side releases them as well. */
const timersHeld = new Set<() => void>();
/** Requests the native side has not answered yet. A job that starts meanwhile is theirs. */
let beginning = 0;

const tellRunning = (now: boolean) => {
  if (now !== running) {
    running = now;
    runningListeners.forEach((listener) => listener());
  }
};

const setRunning = (task: number | null) => {
  currentTask = task;
  if (task === null) {
    timersHeld.forEach((release) => release());
    timersHeld.clear();
  }
  tellRunning(task !== null);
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
        // The job can be over before this reaches JavaScript: then there is nothing to wait for.
        if (currentTask === null && beginning === 0) {
          release();
          return;
        }
        timersHeld.add(release);
      }),
  );
}

const nativeCard = (channel: string | undefined, transfer: Transfer | undefined): NativeCard => ({
  title: card.title,
  subtitle: card.subtitle,
  tapUrl: card.tapUrl ?? null,
  action: card.action?.kind ?? null,
  actionLabel: card.action?.label ?? null,
  channel: channel ?? null,
  needs: card.needs,
  totalBytes: transfer?.total ?? UNKNOWN_BYTES,
  sentBytes: transfer?.sent ?? UNKNOWN_BYTES,
});

native?.addListener('onExpiring', ({ id, reason }) => {
  stoppedTasks.add(id);
  // One that JavaScript never heard was running, or an old one, has nothing to save.
  const saving =
    id === currentTask ? [...expiringListeners].map(async (listener) => listener(reason)) : ([] as Promise<void>[]);
  if (id === currentTask) {
    // Over for anything that would start or go on. The number and the timers stay until `onExpired`.
    tellRunning(false);
  }
  void Promise.allSettled(saving).then(() => ask((module) => module.flushed(id), undefined));
});

native?.addListener('onAction', ({ id, action }) => {
  if (id === currentTask) {
    actionListeners.forEach((listener) => listener(action));
  }
});

if (native?.keepers) {
  native.addListener('onKeepersChange', () => keeperListeners.forEach((listener) => listener()));
}

native?.addListener('onExpired', ({ id, reason }) => {
  stoppedTasks.add(id);
  // An old task that ended late says nothing about the one that runs now.
  if (id !== currentTask) {
    return;
  }
  setRunning(null);
  expiredListeners.forEach((listener) => listener(reason));
});

/** This phone can keep the app running for this kind of work, once the climber starts it. */
export const isAvailable = (mode: WorkMode = 'transfer'): boolean =>
  ask(
    (module) => (mode === 'local' && module.isLocalAvailable ? module.isLocalAvailable() : module.isAvailable()),
    false,
  );

/** The work that runs now may use the GPU in the background, for a video cut. iOS only; false while nothing runs. */
export const canUseGpu = (): boolean => running && ask((module) => module.canUseGpu(), false);

/**
 * An on-phone video cut goes on in the background while this work runs. iOS stops a cut that has no GPU there. Android
 * has no such rule: media3 cuts on a thread of its own, with the application's context and an offscreen surface, so
 * it goes on for as long as the process does, and the job or the service keeps the process. False while nothing runs.
 */
export const keepsCutGoing = (): boolean => running && (Platform.OS === 'android' || canUseGpu());

/** The app is kept running right now. */
export const isRunning = (): boolean => running;

/**
 * What keeps the app running for work of this mode. While work of both kinds runs on Android each has a keeper of its
 * own, and one can be refused or lost while the other goes on. iOS has one task for both.
 */
export function keeperOf(mode: WorkMode = 'transfer'): KeeperState {
  if (!running) {
    return 'none';
  }
  if (!native?.keepers) {
    return 'running';
  }
  const keepers = ask((module) => module.keepers?.(), undefined);
  if (keepers?.running.includes(mode)) {
    return 'running';
  }
  return keepers?.starting.includes(mode) ? 'starting' : 'none';
}

/** Hears when `keeperOf` may have changed while work runs. Android only: elsewhere it changes with `isRunning`. */
export function onKeeperChange(listener: () => void): () => void {
  keeperListeners.add(listener);
  return () => {
    keeperListeners.delete(listener);
  };
}

/**
 * Asks again for what the running work needs and was refused or lost, because the climber asked. Coming back to the
 * app does the same by itself. Nothing on iOS.
 */
export function retry(): void {
  if (running) {
    ask((module) => module.retry?.(), undefined);
  }
}

/**
 * Asks to keep the app running, from the climber's tap, with the app in front. True only once the system has handed
 * the task over or started the job or the service; false when it says no, can't, doesn't in time (two seconds on iOS,
 * five on Android), or stopped it already. While one runs it takes the new words and needs, and Android tries again to
 * start what it could not start before. With both kinds of work the first to start is enough for a yes: `keeperOf`
 * tells them apart.
 */
export async function begin({
  title,
  subtitle,
  channel,
  transfer,
  tapUrl,
  action,
  needs = ['transfer'],
}: WorkRequest): Promise<boolean> {
  if (!native || !needs.some((need) => isAvailable(need === 'transfer' ? 'transfer' : 'local'))) {
    return false;
  }
  beginning += 1;
  try {
    card = { title, subtitle, tapUrl, action, needs };
    const task = await native.begin(nativeCard(channel, transfer));
    // iOS may stop the task before its handover reaches JS. The remembered stops catch one that was heard first, and
    // asking the native side catches one that was not.
    const isBegun =
      typeof task === 'number' &&
      task > 0 &&
      !stoppedTasks.has(task) &&
      (Platform.OS !== 'ios' || ask((module) => module.isRunning(), false));
    stoppedTasks.forEach((stopped) => stopped < task && stoppedTasks.delete(stopped));
    beginning -= 1;
    setRunning(isBegun ? task : null);
    return isBegun;
  } catch {
    beginning -= 1;
    setRunning(null);
    return false;
  }
}

export type WorkUpdate = {
  fraction: number;
  transfer?: Transfer;
  /** Work that joined or left can change what keeps the app running on Android. */
  needs?: readonly WorkNeed[];
} & Partial<WorkWords> &
  CardTaps;

/**
 * How far it is, from 0 to 1. The card never goes back, whatever this says. What is left out stays as it is. Also a
 * sign of life: Android's service stops ten minutes after the last one (`ServiceWatch.kt`), so call it now and then
 * when nothing changed.
 */
export function update({
  fraction,
  title = card.title,
  subtitle = card.subtitle,
  tapUrl = card.tapUrl,
  action = card.action,
  needs = card.needs,
  transfer,
}: WorkUpdate): void {
  if (!running) {
    return;
  }
  card = { title, subtitle, tapUrl, action, needs };
  ask((module) => module.update(fraction, nativeCard(undefined, transfer)), undefined);
}

/** Done: the app is no longer kept running. Nothing that was posted is touched. */
export function end(succeeded: boolean): void {
  // Also while it is being stopped: the native side then waits no longer.
  if (currentTask !== null) {
    ask((module) => module.end(succeeded), undefined);
    setRunning(null);
  }
}

/**
 * The system is about to let the app go: the moment to save how far the work got. The task ends once every listener's
 * promise has settled, and half a second after the stop at the latest (`flushWindow` and `FLUSH_WINDOW_MS` on the
 * native side), done or not. That number is a careful guess: how long the phones really give is unmeasured.
 *
 * Only write to the phone here, never use the network: on Android a job and its network are already gone, and the
 * phone may freeze or end the process at any time. `isRunning` is false from here on. `onExpired` follows.
 */
export function onExpiring(listener: (reason: ExpiredReason) => void | Promise<void>): () => void {
  expiringListeners.add(listener);
  return () => {
    expiringListeners.delete(listener);
  };
}

/** The climber tapped the button on Android's notification. The work goes on until the app stops it. */
export function onAction(listener: (action: ActionKind) => void): () => void {
  actionListeners.add(listener);
  return () => {
    actionListeners.delete(listener);
  };
}

/** Makes Android's channel for notices about work that ended, or gives it this name. Nothing anywhere else. */
export function ensureDoneChannel(name: string): void {
  ask((module) => module.ensureDoneChannel?.(name), undefined);
}

/** The system stopped it, or the climber did in its card. The work itself goes on while the app is in front. */
export function onExpired(listener: (reason: ExpiredReason) => void): () => void {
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
