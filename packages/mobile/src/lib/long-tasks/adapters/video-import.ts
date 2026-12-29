// Importing videos from the phone's library as a long-running task: one row per import (`attempts/import-job.ts`) that
// the review started. The import pipeline has another row, for the whole of its run (`import-run.ts`). The
// engine holds the picked videos themselves, so there is nothing to go on with after a restart and no row is saved
// (`saved-tasks.ts`). docs/mobile/long-running-tasks.md has the states and the id.

import { AppState, Platform } from 'react-native';
import type { Progress, TaskState } from '@boardsesh/long-tasks';
import { importFailure } from '../../attempts/import-failure';
import { retryImport, stopImport } from '../../attempts/import-job';
import {
  canRetry,
  importJob,
  onImportComplete,
  subscribeImport,
  type ImportJob,
  type ImportSlot,
} from '../../attempts/import-job-state';
import { currentArchive } from '../../attempts/use-archive';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { oneRow } from './one-row';
import { openImported } from './open-imported';
import { jobOfReview } from './run-owned-work';
import { importFailedWords, importWords } from './video-import-words';

const KIND = 'video-import';
/** The phone tells about every file up to 4 times a second, and several come in side by side. */
const LOOK_EVERY_MS = 250;
const MEGABYTE = 1024 * 1024;

export type VideoImportIO = {
  tasks: LongTasks;
  job: () => ImportJob | null;
  subscribe: (listener: () => void) => () => void;
  /** Every video came in. The job is gone right after. */
  onComplete: (listener: (landed: number) => void) => () => void;
  /** Whose library the videos go into. */
  owner: (job: ImportJob) => string | null;
  isAway: () => boolean;
  isIos: boolean;
  actions: { stop: () => void; retry: () => void; open: () => void };
  now: () => number;
};

const theApp = (): VideoImportIO => ({
  tasks: longTasks,
  // One that a pipeline run started is a step of that run, which has a row of its own (`import-run.ts`).
  job: () => jobOfReview(importJob()),
  subscribe: subscribeImport,
  onComplete: onImportComplete,
  owner: ({ archive }) => {
    const current = currentArchive();
    return current && current === archive ? current.owner : null;
  },
  // As `import-job.ts` has it: a video that breaks off behind Control Centre or a question of the system (`inactive`) is
  // tried again too, once the app is active. The iCloud queue goes by another rule.
  isAway: () => AppState.currentState !== 'active',
  isIos: Platform.OS === 'ios',
  actions: { stop: stopImport, retry: retryImport, open: () => void openImported() },
  now: Date.now,
});

const isLoading = ({ state }: ImportSlot) => state === 'loading';
const isBehind = (slot: ImportSlot) => canRetry(slot) && slot.problem !== 'full';

/** Videos that are in, or were here already, with the part of the others that arrived. Never a guess. */
function progressOf({ phase, landed, repeats, total, slots }: ImportJob): Progress {
  const fractions = slots.filter(isLoading).flatMap(({ fraction }) => fraction ?? []);
  if (total === 1 && phase === 'importing') {
    return fractions.length > 0 ? { type: 'fraction', fraction: fractions[0] } : { type: 'unknown' };
  }
  const done = landed.length + repeats + Math.min(0.99, partsInTheAir({ slots }));
  return { type: 'units', done, total, unit: 'videos' };
}

/** The parts of the videos on their way, together. */
export const partsInTheAir = ({ slots }: Pick<ImportJob, 'slots'>) =>
  slots.filter(isLoading).reduce((sum, { fraction }) => sum + (fraction ?? 0), 0);

/**
 * A step is a thousandth of the file or a megabyte, and not every report of the phone. Megabytes too: Android doesn't
 * always know how long a file is. One that only started came no further.
 */
export const progressMark = ({ landed, repeats, slots }: ImportJob) =>
  JSON.stringify([
    landed.length,
    repeats,
    slots
      .filter((slot) => isLoading(slot) && (slot.fraction !== null || slot.received !== null))
      .map(({ index, fraction, received }) => [
        index,
        fraction === null ? null : Math.floor(fraction * 1000),
        received === null ? null : Math.floor(received / MEGABYTE),
      ]),
  ]);

/** Nothing but how far the videos on their way are. The engine keeps the slots in their order. */
const hasOnlyMoved = (before: ImportJob, job: ImportJob) =>
  before.phase === job.phase &&
  before.total === job.total &&
  before.repeats === job.repeats &&
  before.landed.length === job.landed.length &&
  before.slots.length === job.slots.length &&
  job.slots.every((slot, at) => {
    const slotBefore = before.slots[at];
    return (
      slot === slotBefore ||
      (slot.index === slotBefore.index &&
        slot.state === slotBefore.state &&
        slot.slow === slotBefore.slow &&
        slot.problem === slotBefore.problem)
    );
  });

function stateOf({ phase, slots, landed, repeats }: ImportJob, goesOnLater: boolean): TaskState {
  if (phase !== 'done') {
    return { is: 'running' };
  }
  const failure = importFailure(slots);
  if (!failure) {
    const result = landed.length > 0 ? importWords('imported', landed.length) : importWords('repeats', repeats);
    return { is: 'done', result };
  }
  return goesOnLater
    ? { is: 'waiting', reason: 'app-open' }
    : { is: 'failed', reason: importFailedWords(failure), isRetryable: slots.some(canRetry) };
}

/** The row of an import as its engine has it. */
export function videoImportFacts(job: ImportJob, goesOnLater: boolean, isIos: boolean) {
  const state = stateOf(job, goesOnLater);
  const isStill = job.phase === 'importing' && job.slots.some(({ state: at, slow }) => at !== 'failed' && slow);
  const isOn = state.is === 'running' || state.is === 'waiting';
  return {
    kind: KIND,
    title: importWords('title', job.total),
    ...(isStill && { subtitle: importWords(isIos ? 'waiting' : 'copying') }),
    progress: progressOf(job),
    state,
    // Nothing asks the system for time: it can cut a file short once the app is out of sight, also while something else
    // keeps the app running. The import starts that file over when they are back.
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: isOn,
    canPause: false,
    // What is in stays, and the rest is still in their photos.
    confirmStop: false,
    // The review can't open by its path: `open` does that. This is only where the videos end up.
    home: { path: '/my-attempts' },
    // It needs the app open, so nobody is promised a word about it while they are away.
    notifyOnDone: 'never',
  } as const;
}

export function connectVideoImport(io: VideoImportIO = theApp()): () => void {
  const { tasks, isIos, actions } = io;
  const { stop, retry, open } = actions;
  const row = oneRow(tasks, io.now);
  let shown: ImportJob | null = null;
  /** The picker is open. The next job is another import, unless it is the one from before again. */
  let isPicking = false;
  let runId: string | null = null;
  let runs = 0;
  let landedAtEnd: number | null = null;
  /** They cleared the row of this run. The import itself is still in the review, with its Try again. */
  let isCleared = false;
  let lookedAt = 0;
  let nextLook: ReturnType<typeof setTimeout> | null = null;
  /** Failed while the app was away. The import tries these again by itself when the climber is back. */
  let leftBehind: ReadonlySet<number> = new Set();

  /** Ending the import would forget videos that can still come in, so only the row goes. */
  const clearRow = () => {
    isCleared = true;
    row.drop();
  };

  const actionsOf = (state: TaskState): RowActions => {
    if (state.is === 'running' || state.is === 'waiting') {
      return { stop, open };
    }
    if (state.is === 'failed' && state.isRetryable) {
      return { clear: clearRow, open, retry };
    }
    return { clear: stop, open };
  };

  /** The engine forgot the import. */
  const tellEnd = (before: ImportJob | null) => {
    const record = row.record();
    if (!before || !record) {
      return;
    }
    // Over and dismissed, or it ended because its account left: then nobody stopped it.
    if (before.phase === 'done' || io.owner(before) === null) {
      row.drop();
      return;
    }
    const { subtitle: _subtitle, ...facts } = record;
    const state: TaskState =
      landedAtEnd === null ? { is: 'stopped' } : { is: 'done', result: importWords('imported', landedAtEnd) };
    const { total } = before;
    const whole: Progress = { type: 'units', done: total, total, unit: 'videos' };
    const ended = { ...facts, state, canStop: false, ...(state.is === 'done' && { progress: whole }) };
    row.tell(ended, 'over', { clear: row.drop, open });
  };

  const cancelNextLook = () => {
    if (nextLook !== null) {
      clearTimeout(nextLook);
      nextLook = null;
    }
  };

  const look = () => {
    cancelNextLook();
    lookedAt = io.now();
    const job = io.job();
    if (job?.phase === 'choosing') {
      // Nothing is on its way yet. An import that failed is still there when they back out.
      isPicking = true;
      return;
    }
    const before = shown;
    const isNew = runId === null || (isPicking && job !== before);
    isPicking = false;
    shown = job;
    if (!job) {
      tellEnd(before);
      runId = null;
      landedAtEnd = null;
      return;
    }
    if (isNew) {
      runs += 1;
      runId = `${KIND}:${io.now()}-${runs}`;
      leftBehind = new Set();
    }
    // Trying again in the review brings the row back.
    isCleared &&= !isNew && job.phase === 'done';
    const failedBefore = new Set(isNew ? [] : before?.slots.flatMap((slot) => (isBehind(slot) ? slot.index : [])));
    leftBehind = new Set(
      job.slots.flatMap((slot) => {
        const isLeft = failedBefore.has(slot.index) ? leftBehind.has(slot.index) : io.isAway();
        return isBehind(slot) && isLeft ? slot.index : [];
      }),
    );
    const owner = io.owner(job);
    if (runId === null || owner === null) {
      row.drop();
      return;
    }
    if (isCleared) {
      return;
    }
    const facts = videoImportFacts(job, io.isAway() && leftBehind.size > 0, isIos);
    row.tell({ ...facts, id: runId, owner }, progressMark(job), actionsOf(facts.state));
  };

  /** What only came further can wait a moment. Anything else shows at once. */
  const hear = () => {
    const job = io.job();
    const wait = LOOK_EVERY_MS - (io.now() - lookedAt);
    if (!job || !shown || isPicking || wait <= 0 || !hasOnlyMoved(shown, job)) {
      look();
    } else {
      // A clock set back would make this long.
      nextLook ??= setTimeout(look, Math.min(wait, LOOK_EVERY_MS));
    }
  };
  look();
  const leave = [
    row.leave,
    cancelNextLook,
    io.subscribe(hear),
    io.onComplete((landed) => {
      landedAtEnd = landed;
    }),
    tasks.subscribeOwner(look),
  ];
  return () => leave.forEach((stopHearing) => stopHearing());
}
