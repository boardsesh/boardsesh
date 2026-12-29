// The one check of how videos end. It belongs to no screen: a review starts it and says which videos there are, and it
// goes on when that review closes. What it found stays in memory for as long as the climber's archive is open, so the
// review shows it when it is opened again. Never on the phone's storage, in a log or on the server.

import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isLongTasksOn } from '../long-tasks/long-tasks-flag';
import { subscribeArchive } from './changes';
import {
  pausedReading,
  settledReading,
  viewScan,
  type Outcomes,
  type Reading,
  type Readings,
  type Requested,
} from './ending-scan-readings';
import { readEnding } from './read-ending';
import type { ReviewClip } from './review';
import { mayScan, readOnOneDevice, stopWhenAway } from './scan-away';
import { isPhoneNeeded, subscribePhoneNeeded } from './scan-rests';
import { scanRun } from './scan-run';
import type { Archive } from './use-archive';

/**
 * How the run is doing. `set-aside`: the climber opened a video or did something else in the review. `interrupted`:
 * the app was left without the system keeping it running, Vision stopped, or the phone was needed for something else. All but `done` go on where they were.
 */
export type ScanRunStatus = 'running' | 'cooling' | 'interrupted' | 'set-aside' | 'stopped' | 'done';

/** The last run, in numbers. Try again goes on with the same one. A check after a finished one is a new run. */
export type EndingScanRun = {
  id: string;
  owner: string;
  status: ScanRunStatus;
  checked: number;
  total: number;
  /** How many look like sends. */
  likely: number;
  startedAt: number;
  /** When it last started or went on. */
  resumedAt: number;
  updatedAt: number;
};

export type EndingScanState = {
  archive: Archive | null;
  readings: Readings;
  isRunning: boolean;
  requested?: Requested;
  run: EndingScanRun | null;
};

type Videos = { clips: readonly ReviewClip[]; outcomes?: Outcomes };
type Active = {
  controller: AbortController;
  token: symbol;
  stopHearingApp: () => void;
  stopHearingWork: () => void;
  pause?: () => void;
};

/** Two videos of one post are cut one after the other. No use in going on between them. */
export const REST_AFTER_MS = 1000;

const NOTHING: EndingScanState = { archive: null, readings: new Map(), isRunning: false, run: null };
const NO_VIDEOS: Videos = { clips: [] };

/** This build can look at how a video ends. */
export const canCheckEndings = () =>
  !!(attemptStorage?.reserveEnding && attemptStorage.cancelEnding && attemptStorage.reviewEnding);

/** With the flag off the check ends with its review, so it never meets what it would make room for. */
const mustRest = () => isLongTasksOn() && isPhoneNeeded();

function createEndingScan() {
  const listeners = new Set<() => void>();
  let state = NOTHING;
  let videos = NO_VIDEOS;
  let active: Active | null = null;
  let runs = 0;
  let beingRead: string | null = null;
  let stopHearingArchive: (() => void) | null = null;
  /** The review that is open says when a check can't start: while a video plays, or while it saves. */
  let isBlocked: (() => boolean) | null = null;
  /** It made room for something else, and goes on by itself once that is over. Calling this takes that back. */
  let stopWaiting: (() => void) | null = null;

  const show = (change: Partial<EndingScanState>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const view = (isRunning = state.isRunning) =>
    viewScan({ ...videos, readings: state.readings, requested: state.requested, isRunning });

  const counted = (status: ScanRunStatus): EndingScanRun | null => {
    const { done, targets, likely } = view(status === 'running');
    return (
      state.run && {
        ...state.run,
        status,
        checked: done,
        total: targets.length,
        likely: likely.length,
        updatedAt: Date.now(),
      }
    );
  };

  /** Ends the work, whatever Photos or Vision still do. What they come back with no longer counts. */
  const letGo = (): Active | null => {
    const ended = active;
    active = null;
    beingRead = null;
    ended?.stopHearingApp();
    ended?.stopHearingWork();
    ended?.controller.abort();
    return ended;
  };

  const finish = (status: Exclude<ScanRunStatus, 'running'>) => {
    const ended = letGo();
    if (!ended) {
      return;
    }
    const run = counted(status);
    show({ isRunning: false, run });
    const { checked = 0, likely = 0 } = run ?? {};
    scanRun.end(ended.token, { finished: status === 'done', checked, likely });
  };

  /** Stops with the video that is being read marked as cut off, so Save and Try again know about it. */
  const pauseAs = (status: 'interrupted' | 'set-aside' | 'stopped') => {
    active?.pause?.();
    finish(status);
  };

  const noLongerWaits = () => {
    stopWaiting?.();
    stopWaiting = null;
  };

  /** Goes on after a moment with the phone free and the app in front: a check only starts there. */
  const goOnWhenFree = () => {
    noLongerWaits();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (isFront = AppState.currentState === 'active') => {
      clearTimeout(timer);
      if (isFront && !mustRest()) {
        timer = setTimeout(() => {
          noLongerWaits();
          void start();
        }, REST_AFTER_MS);
      }
    };
    const stopHearingWork = subscribePhoneNeeded(() => look());
    const app = AppState.addEventListener('change', (appState) => look(appState === 'active'));
    stopWaiting = () => {
      clearTimeout(timer);
      stopHearingWork();
      app.remove();
    };
    look();
  };

  /** Another account, or another archive of this one: nothing of the last one stays in memory. */
  const forget = () => {
    noLongerWaits();
    const ended = letGo();
    stopHearingArchive?.();
    stopHearingArchive = null;
    videos = NO_VIDEOS;
    if (state !== NOTHING) {
      state = NOTHING;
      listeners.forEach((listener) => listener());
    }
    if (ended) {
      scanRun.end(ended.token, { finished: false, checked: 0, likely: 0 });
    }
  };

  /** Goes through the videos one at a time. Resolves with how the run ended, or null when somebody else ended it. */
  const readAll = async (archive: Archive, mine: Active): Promise<'done' | 'cooling' | 'interrupted' | null> => {
    const { signal } = mine.controller;
    const mayGoOn = () => !signal.aborted && archive.current() && mayScan();
    // A retry goes by what was known before it, not by what it finds on the way.
    const { remaining, checked } = view();
    const keep = (clip: ReviewClip, reading: Reading) => {
      show({ readings: new Map(state.readings).set(clip.id, reading) });
    };
    for (const clip of remaining) {
      if (!mayGoOn()) {
        break;
      }
      // Answered or changed since the start.
      if (
        !view().remaining.some(({ id, sourceRevision }) => id === clip.id && sourceRevision === clip.sourceRevision)
      ) {
        continue;
      }
      mine.pause = () => keep(clip, pausedReading(clip, 'interrupted', checked));
      beingRead = clip.id;
      const reading = await readOnOneDevice((cancel) => readEnding(archive, clip, cancel), signal);
      if (!signal.aborted) {
        beingRead = null;
      }
      mine.pause = undefined;
      if (!mayGoOn()) {
        break;
      }
      if (reading === 'cooling' || reading === 'moved') {
        const status = reading === 'cooling' ? 'cooling' : 'interrupted';
        keep(clip, pausedReading(clip, status, checked));
        return status;
      }
      const settled = settledReading(clip, reading, checked);
      keep(clip, settled);
      if (settled.state === 'cooling' || settled.state === 'interrupted') {
        return settled.state;
      }
      report();
    }
    if (signal.aborted) {
      return null;
    }
    return mayGoOn() ? 'done' : 'interrupted';
  };

  /** Says how far it is, only when that changed: a review looks again at every render. */
  const report = () => {
    const run = counted('running');
    if (!active || !run) {
      return;
    }
    const { status, checked, total, likely } = run;
    const said = state.run;
    if (said?.status !== status || said.checked !== checked || said.total !== total || said.likely !== likely) {
      show({ run });
    }
    scanRun.progress(active.token, { checked, total });
  };

  const newRun = (owner: string): EndingScanRun => {
    const now = Date.now();
    runs += 1;
    const counts = { checked: 0, total: 0, likely: 0 };
    return {
      id: `${now}-${runs}`,
      owner,
      status: 'running',
      ...counts,
      startedAt: now,
      resumedAt: now,
      updatedAt: now,
    };
  };

  /**
   * Only from a tap: Find the sends, Suggest trims, Scan video or Try again, here or in the list of tasks. Or to go on
   * after making room.
   */
  async function start(): Promise<void> {
    const { archive, run } = state;
    const canStart = canCheckEndings() && !active && archive?.current() && AppState.currentState === 'active';
    if (!canStart || !archive || isBlocked?.() || view().remaining.length === 0) {
      return;
    }
    noLongerWaits();
    const { targets, done, remaining, checked } = view();
    const resumedAt = Date.now();
    const requested = new Map(
      targets.filter(({ outcome }) => outcome).map(({ id, sourceRevision }) => [id, sourceRevision]),
    );
    const current = run && run.status !== 'done' ? { ...run, resumedAt } : newRun(archive.owner);
    const [next] = remaining;
    if (mustRest() && next) {
      const readings = new Map(state.readings).set(next.id, pausedReading(next, 'interrupted', checked));
      state = { ...state, readings, requested, run: current };
      show({ run: counted('interrupted') });
      goOnWhenFree();
      return;
    }
    const mine: Active = {
      controller: new AbortController(),
      token: scanRun.begin({ checked: done, total: targets.length }),
      stopHearingApp: stopWhenAway(() => pauseAs('interrupted')),
      stopHearingWork: subscribePhoneNeeded(() => {
        if (mustRest()) {
          pauseAs('interrupted');
          goOnWhenFree();
        }
      }),
    };
    active = mine;
    state = { ...state, isRunning: true, requested };
    show({ run: { ...current, status: 'running', updatedAt: resumedAt } });
    report();
    let end: Awaited<ReturnType<typeof readAll>> = 'interrupted';
    try {
      end = await readAll(archive, mine);
    } finally {
      if (active === mine) {
        if (archive.current()) {
          finish(end ?? 'interrupted');
        } else {
          forget();
        }
      }
    }
  }

  return {
    state: (): EndingScanState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * The review says which videos it has now. Null while it is still reading them: an empty list would end the check
     * that goes on, because there would be nothing left to check.
     */
    look(archive: Archive, now: Videos | null): void {
      if (state.archive !== archive) {
        forget();
        state = { ...NOTHING, archive };
        stopHearingArchive = subscribeArchive(() => {
          if (!archive.current()) {
            forget();
          }
        });
      }
      if (now === null) {
        return;
      }
      videos = now;
      if (view().remaining.length > 0) {
        report();
      } else if (active) {
        finish('done');
      } else if (state.run && state.run.status !== 'done') {
        // They answered the rest themselves, so there is nothing to go on with.
        noLongerWaits();
        show({ run: null });
      }
    },
    start,
    /** The climber's Stop. Save becomes available now, even if Photos or Vision takes longer to stop. */
    stop: (): void => {
      noLongerWaits();
      if (active) {
        pauseAs('stopped');
      } else if (state.run && state.run.status !== 'done') {
        show({ run: { ...state.run, status: 'stopped', updatedAt: Date.now() } });
      }
    },
    /** The climber went on to something in the review that the check can't run beside. */
    setAside: () => {
      noLongerWaits();
      pauseAs('set-aside');
    },
    /** Whether this archive's videos are being checked now. */
    isRunning: (archive: Archive) => active !== null && state.archive === archive,
    /** Its file is open for the check now, so nobody files or moves it meanwhile. */
    isBeingRead: (videoId: string) => beingRead === videoId,
    /** A review is open. */
    hasReview: () => isBlocked !== null,
    /** Until the returned function is called, `start` asks first. */
    guard(blocked: () => boolean): () => void {
      isBlocked = blocked;
      return () => {
        if (isBlocked === blocked) {
          isBlocked = null;
        }
      };
    },
    /** Drops the run that ended. What it found stays with the videos. */
    clearRun(): void {
      if (!active && state.run) {
        show({ run: null });
      }
    },
    forget,
  };
}

/** The app's one check: the native side reads one video at a time, whoever asks. */
export const endingScan = createEndingScan();
