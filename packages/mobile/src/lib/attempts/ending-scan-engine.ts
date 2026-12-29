// The one check of how videos end. It belongs to no screen: a review starts it and says which videos there are, and it
// goes on when that review closes. What it found is kept beside the videos on this phone (`stored-endings.ts`), so the
// next check only reads the videos that are left, also after a restart. Never in a log or on the server.

import type { VideoTrim } from '@boardsesh/video-edit';
import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isLongTasksOn } from '../long-tasks/long-tasks-flag';
import { subscribeArchive } from './changes';
import {
  pausedReading,
  scannable,
  settledReading,
  suggestedTrim,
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
import { keepReading, keepTrimAnswer, storedReadings } from './stored-endings';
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

/** A screen failed on what was brought back. That says nothing about the archive, so it is reported as what it is. */
function failedToShow(error: unknown) {
  void import('../error-reporting')
    .then(({ reportHandledError }) => reportHandledError(error, { tags: { source: 'ending-scan', op: 'show' } }))
    .catch(() => {});
}

/** The app has one, `endingScan`. */
export function createEndingScan() {
  const listeners = new Set<() => void>();
  let state = NOTHING;
  let videos = NO_VIDEOS;
  let active: Active | null = null;
  let runs = 0;
  /** The videos that were looked up in the archive, each with the version it had then. */
  let lookedUp = new Map<string, number | undefined>();
  /** What the archive still has to answer. */
  let lookup: Promise<unknown> | null = null;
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
    lookedUp = new Map();
    lookup = null;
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
      const reading = await readOnOneDevice((cancel) => readEnding(archive, clip, cancel), signal);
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
      // A pause has nothing new to say, so only this is kept. The next video doesn't wait for it.
      void keepReading(archive, clip.id, settled);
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

  /** The videos or what is known about them changed, so there can be nothing left to check. */
  const settle = () => {
    if (view().remaining.length > 0) {
      report();
    } else if (active) {
      finish('done');
    } else if (state.run && state.run.status !== 'done') {
      // They answered the rest themselves, so there is nothing to go on with.
      noLongerWaits();
      show({ run: null });
    }
  };

  /** Brings back what an earlier check found about these videos. Each version is only looked up once. */
  const lookUp = (archive: Archive, clips: readonly ReviewClip[]) => {
    const asked = lookedUp;
    const wanted = clips.filter(
      (clip) => scannable(clip) && !(asked.has(clip.id) && asked.get(clip.id) === clip.sourceRevision),
    );
    if (!wanted.length || !canCheckEndings()) {
      return;
    }
    wanted.forEach(({ id, sourceRevision }) => asked.set(id, sourceRevision));
    const answer = storedReadings(archive, wanted).then((stored) => {
      if (asked !== lookedUp || !archive.current()) {
        return;
      }
      const readings = new Map(state.readings);
      for (const [id, reading] of stored) {
        const known = readings.get(id);
        // One that was made since is newer.
        if (!known || known.sourceRevision !== reading.sourceRevision) {
          readings.set(id, reading);
        }
      }
      if (stored.size) {
        show({ readings });
        settle();
      }
    });
    // Never rejects, because a check waits for it. An archive that can't be read answers with nothing, so what
    // arrives here was thrown by whoever listens.
    const all = Promise.all([lookup, answer])
      .catch(failedToShow)
      .then(() => {
        if (lookup === all) {
          lookup = null;
        }
      });
    lookup = all;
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
    const asked = state.archive;
    // There may be nothing left to check, and then there is no run, no card and no row.
    while (lookup) {
      await lookup;
    }
    if (state.archive !== asked) {
      return;
    }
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
      settle();
      lookUp(archive, now.clips);
    },
    /**
     * They took a suggested trim or undid it. `offered` is what they saw: a newer reading waits for its own tap.
     * `answer` gets what they said before, and undefined takes that back.
     */
    answerTrims(
      offered: ReadonlyMap<string, VideoTrim>,
      answer: (before: boolean | undefined) => boolean | undefined,
    ): void {
      const { archive } = state;
      const readings = new Map(state.readings);
      const changed = new Map<boolean | undefined, string[]>();
      for (const [id, trim] of offered) {
        const reading = readings.get(id);
        const isTrimUsed = answer(reading?.isTrimUsed);
        if (reading && suggestedTrim(reading) === trim && isTrimUsed !== reading.isTrimUsed) {
          readings.set(id, { ...reading, isTrimUsed });
          changed.set(isTrimUsed, [...(changed.get(isTrimUsed) ?? []), id]);
        }
      }
      if (!archive || !changed.size) {
        return;
      }
      show({ readings });
      changed.forEach((ids, isTrimUsed) => void keepTrimAnswer(archive, ids, isTrimUsed));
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
