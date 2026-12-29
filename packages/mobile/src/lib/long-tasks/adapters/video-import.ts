// Importing videos from the phone's library as a long-running task: one row per import (`attempts/import-job.ts`). The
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
import { importFailedWords, importWords } from './video-import-words';

const KIND = 'video-import';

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
  job: importJob,
  subscribe: subscribeImport,
  onComplete: onImportComplete,
  owner: ({ archive }) => {
    const current = currentArchive();
    return current && current === archive ? current.owner : null;
  },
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
  const inTheAir = fractions.reduce((sum, fraction) => sum + fraction, 0);
  return { type: 'units', done: landed.length + repeats + Math.min(0.99, inTheAir), total, unit: 'videos' };
}

/** Bytes too: Android doesn't always know how long a file is. One that only started came no further. */
const progressMark = ({ landed, repeats, slots }: ImportJob) =>
  JSON.stringify([
    landed.length,
    repeats,
    slots
      .filter((slot) => isLoading(slot) && (slot.fraction !== null || slot.received !== null))
      .map(({ index, fraction, received }) => [index, fraction, received]),
  ]);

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
    ? { is: 'paused', by: 'system' }
    : { is: 'failed', reason: importFailedWords(failure), isRetryable: slots.some(canRetry) };
}

/** The row of an import as its engine has it. */
export function videoImportFacts(job: ImportJob, goesOnLater: boolean, isIos: boolean) {
  const state = stateOf(job, goesOnLater);
  const isStill = job.phase === 'importing' && job.slots.some(({ state: at, slow }) => at !== 'failed' && slow);
  const isOn = state.is === 'running' || state.is === 'paused';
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
    // No other notice says it.
    notifyOnDone: 'when-away',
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
  /** Failed while the app was away. The import tries these again by itself when the climber is back. */
  let leftBehind: ReadonlySet<number> = new Set();

  const actionsOf = (state: TaskState): RowActions => {
    if (state.is === 'running' || state.is === 'paused') {
      return { stop, open };
    }
    return { clear: stop, open, ...(state.is === 'failed' && state.isRetryable && { retry }) };
  };

  /** The engine forgot the import. */
  const tellEnd = (before: ImportJob | null) => {
    const record = row.record();
    if (!before || !record) {
      return;
    }
    if (before.phase === 'done') {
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

  const look = () => {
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
    const failedBefore = new Set(isNew ? [] : before?.slots.flatMap((slot) => (isBehind(slot) ? slot.index : [])));
    leftBehind = new Set(
      job.slots.flatMap((slot) => {
        const isLeft = failedBefore.has(slot.index) ? leftBehind.has(slot.index) : io.isAway();
        return isBehind(slot) && isLeft ? slot.index : [];
      }),
    );
    const owner = io.owner(job);
    if (runId === null || owner === null) {
      return;
    }
    const facts = videoImportFacts(job, io.isAway() && leftBehind.size > 0, isIos);
    row.tell({ ...facts, id: runId, owner }, progressMark(job), actionsOf(facts.state));
  };
  look();
  const leave = [
    row.leave,
    io.subscribe(look),
    io.onComplete((landed) => {
      landedAtEnd = landed;
    }),
    tasks.subscribeOwner(look),
  ];
  return () => leave.forEach((stopHearing) => stopHearing());
}
