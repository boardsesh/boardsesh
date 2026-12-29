// The one check of how videos end. It belongs to no screen: a review or an import (`import-pipeline/send-check.ts`)
// starts it and says which videos there are, and it goes on when the review closes. What it found is kept beside the
// videos on this phone (`stored-endings.ts`), so the next check only reads the videos that are left, also after a
// restart. Never in a log or on the server.

import type { VideoTrim } from '@boardsesh/video-edit';
import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isLongTasksOn } from '../long-tasks/long-tasks-flag';
import { subscribeArchive } from './changes';
import {
  pausedReading,
  scannable,
  suggestedTrim,
  viewImportScan,
  viewScan,
  type Outcomes,
  type Readings,
  type Requested,
} from './ending-scan-readings';
import type { ReviewClip } from './review';
import { stopWhenAway } from './scan-away';
import { readVideos, type ReadingTurn } from './scan-loop';
import { isPhoneNeeded, subscribePhoneNeeded } from './scan-rests';
import { scanRun } from './scan-run';
import { whenPhoneIsFree } from './scan-waits';
import { keepTrimAnswer } from './stored-endings';
import { StoredLookup } from './stored-lookup';
import type { Archive } from './use-archive';

export { REST_AFTER_MS } from './scan-waits';

/**
 * How the run is doing. `set-aside`: the climber opened a video or did something else in the review. `interrupted`:
 * the app was left without the system keeping it running, Vision stopped, or the phone was needed for something else. All but `done` go on where they were.
 */
export type ScanRunStatus = 'running' | 'cooling' | 'interrupted' | 'set-aside' | 'stopped' | 'done';

/** Whose videos are checked. The review's check needs a tap. The one of an import starts by itself. */
export type ScanAsker = 'review' | 'import';

/** The last run, in numbers. Try again goes on with the same one. A check after a finished one is a new run. */
export type EndingScanRun = {
  id: string;
  owner: string;
  asker: ScanAsker;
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
  /** The video that is being read right now. */
  readingId: string | null;
  requested?: Requested;
  run: EndingScanRun | null;
};

export type ScanVideos = { clips: readonly ReviewClip[]; outcomes?: Outcomes };
type Active = ReadingTurn & { token: symbol; stopHearingApp: () => void; stopHearingWork: () => void };

const NOTHING: EndingScanState = { archive: null, readings: new Map(), isRunning: false, readingId: null, run: null };
const noVideos = (): Record<ScanAsker, ScanVideos | null> => ({ review: null, import: null });
const NO_CLIPS: ScanVideos = { clips: [] };

/** This build can look at how a video ends. */
export const canCheckEndings = () =>
  !!(attemptStorage?.reserveEnding && attemptStorage.cancelEnding && attemptStorage.reviewEnding);

/** With the flag off the review's check ends with its review, so it never meets what it would make room for. */
const mustRest = (asker: ScanAsker) => (asker === 'import' || isLongTasksOn()) && isPhoneNeeded();

/** The app has one, `endingScan`. */
export function createEndingScan() {
  const listeners = new Set<() => void>();
  let state = NOTHING;
  let videos = noVideos();
  let active: Active | null = null;
  let runs = 0;
  /** Of an import: the climber has these open or had them, so they come last. */
  let last = new Set<string>();
  /** The import's check could not start or was set aside, and goes on once the review lets it. */
  let waitsForReview = false;
  let stopHearingArchive: (() => void) | null = null;
  /** The review that is open says when a check can't start: while a video plays, or while it saves. */
  let isBlocked: (() => boolean) | null = null;
  /** It made room for something else, and goes on by itself once that is over. Calling this takes that back. */
  let stopWaiting: (() => void) | null = null;

  const show = (change: Partial<EndingScanState>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  const askerNow = (): ScanAsker => state.run?.asker ?? 'review';
  const viewOf = (asker: ScanAsker, isRunning = state.isRunning) => {
    const { readings, requested } = state;
    const known = { ...(videos[asker] ?? NO_CLIPS), readings };
    return asker === 'import' ? viewImportScan(known, last) : viewScan({ ...known, requested, isRunning });
  };
  const view = (isRunning?: boolean) => viewOf(askerNow(), isRunning);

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
    state = { ...state, readingId: null };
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

  const goOnWhenFree = (asker: ScanAsker) => {
    noLongerWaits();
    stopWaiting = whenPhoneIsFree(
      () => mustRest(asker),
      () => {
        stopWaiting = null;
        void start(asker, { isByItself: asker === 'import' });
      },
    );
  };

  /** Another account, or another archive of this one: nothing of the last one stays in memory. */
  const forget = () => {
    noLongerWaits();
    const hadNothing = state === NOTHING;
    const ended = letGo();
    stopHearingArchive?.();
    stopHearingArchive = null;
    videos = noVideos();
    last = new Set();
    waitsForReview = false;
    lookup.forget();
    state = NOTHING;
    if (!hadNothing) {
      listeners.forEach((listener) => listener());
    }
    if (ended) {
      scanRun.end(ended.token, { finished: false, checked: 0, likely: 0 });
    }
  };

  const readAll = (archive: Archive, mine: Active, asker: ScanAsker) =>
    readVideos(archive, mine, {
      view: () => viewOf(asker),
      // A tap is about the videos of that moment. An import checks whatever is in by the time it gets there.
      onlyThese: asker === 'review',
      onReading: (readingId) => show({ readingId }),
      keep: ({ id }, reading) => show({ readings: new Map(state.readings).set(id, reading), readingId: null }),
      onSettled: () => report(),
    });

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
  const settle = (asker: ScanAsker) => {
    if (askerNow() !== asker) {
      return;
    }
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

  const lookup = new StoredLookup((stored) => {
    const readings = new Map(state.readings);
    for (const [id, reading] of stored) {
      const known = readings.get(id);
      // One that was made since is newer.
      if (!known || known.sourceRevision !== reading.sourceRevision) {
        readings.set(id, reading);
      }
    }
    show({ readings });
    settle(askerNow());
  });

  const newRun = (owner: string, asker: ScanAsker): EndingScanRun => {
    const now = Date.now();
    runs += 1;
    const counts = { checked: 0, total: 0, likely: 0 };
    return {
      id: `${now}-${runs}`,
      owner,
      asker,
      status: 'running',
      ...counts,
      startedAt: now,
      resumedAt: now,
      updatedAt: now,
    };
  };

  /**
   * For the review only from a tap: Find the sends, Suggest trims, Scan video or Try again, here or in the list of
   * tasks. Or to go on after making room. An import starts its own. `isByItself`: no tap came just before, so the
   * system is not asked for its card.
   */
  async function start(asker: ScanAsker = 'review', { isByItself = false } = {}): Promise<void> {
    const asked = state.archive;
    const lookingUp = lookup.settled();
    if (lookingUp) {
      // There may be nothing left to check, and then there is no run, no card and no row.
      await lookingUp;
    }
    if (state.archive !== asked) {
      return;
    }
    const { archive, run } = state;
    const canStart = canCheckEndings() && !active && archive?.current() && AppState.currentState === 'active';
    if (!canStart || !archive || viewOf(asker).remaining.length === 0) {
      return;
    }
    if (isBlocked?.()) {
      waitsForReview ||= asker === 'import';
      return;
    }
    noLongerWaits();
    const { targets, done, remaining, checked } = viewOf(asker);
    const resumedAt = Date.now();
    // An import asks for none of the labelled ones, and leaves what the review asked for.
    const requested =
      asker === 'import'
        ? state.requested
        : new Map(targets.filter(({ outcome }) => outcome).map(({ id, sourceRevision }) => [id, sourceRevision]));
    const isSameRun = run && run.asker === asker && run.status !== 'done';
    const current = isSameRun ? { ...run, resumedAt } : newRun(archive.owner, asker);
    const [next] = remaining;
    if (mustRest(asker) && next) {
      const readings = new Map(state.readings).set(next.id, pausedReading(next, 'interrupted', checked));
      state = { ...state, readings, requested, run: current };
      show({ run: counted('interrupted') });
      goOnWhenFree(asker);
      return;
    }
    const mine: Active = {
      controller: new AbortController(),
      token: scanRun.begin({ checked: done, total: targets.length, ...(isByItself && { isByItself }) }),
      stopHearingApp: stopWhenAway(() => pauseAs('interrupted')),
      stopHearingWork: subscribePhoneNeeded(() => {
        if (mustRest(asker)) {
          pauseAs('interrupted');
          goOnWhenFree(asker);
        }
      }),
    };
    active = mine;
    state = { ...state, isRunning: true, requested };
    show({ run: { ...current, status: 'running', updatedAt: resumedAt } });
    report();
    let end: Awaited<ReturnType<typeof readAll>> = 'interrupted';
    try {
      end = await readAll(archive, mine, asker);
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

  /** The review lets the import's check go on: the climber is back on the list, or gone. */
  const freeForImport = () => {
    if (waitsForReview && !isBlocked?.()) {
      waitsForReview = false;
      void start('import', { isByItself: true });
    }
  };

  return {
    state: (): EndingScanState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Nobody may file or remove this one now. */
    isBeingRead: (id: string): boolean => active !== null && state.readingId === id,
    /**
     * The review, or an import, says which videos it has now. Null while it is still reading them: an empty list would
     * end the check that goes on, because there would be nothing left to check.
     */
    look(archive: Archive, now: ScanVideos | null, asker: ScanAsker = 'review'): void {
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
      videos[asker] = now;
      settle(asker);
      const { readingId } = state;
      if (asker === 'import' && readingId && askerNow() === asker) {
        // The climber answered it meanwhile.
        if (!view().remaining.some(({ id }) => id === readingId)) {
          active?.leaveVideo?.();
        }
      }
      if (canCheckEndings()) {
        lookup.ask(archive, now.clips.filter(scannable));
      }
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
    /** What is known about the videos of the import, and which are still to be read, the next one first. */
    importView: () => viewOf('import'),
    /** When everything that is stored about the videos is here. */
    known: async () => lookup.settled(),
    /** The climber has this one open, so an import reads it after all the others. */
    putLast(id: string): void {
      last.add(id);
      if (askerNow() === 'import' && state.readingId === id && view().remaining.some((clip) => clip.id !== id)) {
        active?.leaveVideo?.();
      }
    },
    /** The import is over or was stopped. What was found stays with the videos. */
    dropImport(archive: Archive): void {
      if (state.archive !== archive || !videos.import) {
        return;
      }
      if (state.run?.asker === 'import') {
        noLongerWaits();
        pauseAs('stopped');
        show({ run: null });
      }
      videos.import = null;
      last = new Set();
      waitsForReview = false;
    },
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
      waitsForReview ||= askerNow() === 'import' && (active !== null || stopWaiting !== null);
      noLongerWaits();
      pauseAs('set-aside');
    },
    freeForImport,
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
          freeForImport();
        }
      };
    },
    /** Drops the run that ended. What it found stays with the videos. */
    clearRun(): void {
      if (!active && state.run) {
        show({ run: null });
      }
    },
    /** With the `long-tasks` flag off nothing shows the review's check once it closed. An import's check goes on. */
    closeReview(): void {
      if (!videos.import) {
        forget();
      } else if (askerNow() === 'review') {
        noLongerWaits();
        pauseAs('interrupted');
        show({ run: null });
      }
    },
    forget,
  };
}

/** The app's one check: the native side reads one video at a time, whoever asks. */
export const endingScan = createEndingScan();
