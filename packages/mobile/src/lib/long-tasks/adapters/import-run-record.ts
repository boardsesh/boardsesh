// One import from the picker to the last answer, as one task. docs/mobile/long-running-tasks.md has the states.

import type { Progress, TaskState, Tier, Words } from '@boardsesh/long-tasks';
import type { ImportStep } from '../../../components/attempts/open-review';
import type { ScanRunStatus } from '../../attempts/ending-scan-engine';
import { importFailure } from '../../attempts/import-failure';
import { countOf, idsOf, type ImportRun } from '../../attempts/import-pipeline/state';
import { isChecking, runProgress } from './import-run-phases';
import { leftOverWords, runWords } from './import-run-words';
import { importFailedWords, importWords } from './video-import-words';

/** What the record needs next to the run itself. */
export type RunSurroundings = {
  /** What an import goes through on this phone. */
  phases: readonly string[];
  /** Parts of videos that are on their way, together. */
  inTheAir: number;
  /** The check of how videos end. Null when there is none. */
  scan: ScanRunStatus | null;
  /** The system keeps the app running for that check, or was asked to a moment ago. */
  isKeptRunning: boolean;
  /** Android only grants background time once the import's foreground service is running. */
  importTier: Tier;
  isAway: boolean;
  canRetry: boolean;
  /** Some broke off while the app was away. They are tried again once it is back. */
  goesOnLater: boolean;
  /** Of the row that is there now: how far it got is all there is to say once it failed or was stopped. */
  progressBefore?: Progress;
};

function checkingState({ check }: ImportRun, { scan, isAway }: RunSurroundings): TaskState {
  if (check?.hold === 'paused') {
    return { is: 'paused', by: 'user' };
  }
  switch (scan) {
    case 'cooling':
      return { is: 'paused', by: 'heat' };
    case 'interrupted':
    case 'set-aside':
      return { is: 'paused', by: 'system' };
    case 'running':
      return { is: 'running' };
    default:
      // It only starts with the app in front.
      return isAway ? { is: 'paused', by: 'system' } : { is: 'running' };
  }
}

function waitingState({ questions, waitingFor, isOffline, isReduced }: ImportRun): TaskState {
  if (questions.length > 0 || waitingFor === 'answer') {
    return { is: 'waiting', reason: 'climber-answer' };
  }
  if (isOffline) {
    return { is: 'waiting', reason: 'signal' };
  }
  // Without the app's providers it matches again in a moment, by itself.
  return waitingFor === 'logbook' && !isReduced ? { is: 'waiting', reason: 'server' } : { is: 'queued' };
}

function failedReason({ videos }: ImportRun): Words {
  const problems = videos.map(({ state, problem }) => problem ?? (state === 'lost' ? 'lost' : null));
  const failure = importFailure(problems.flatMap((problem) => (problem === null ? [] : [{ problem }])));
  return failure ? importFailedWords(failure) : runWords('leftOut', { count: videos.length });
}

function stateOf(run: ImportRun, around: RunSurroundings): TaskState {
  if (isChecking(run)) {
    return checkingState(run, around);
  }
  if (around.goesOnLater) {
    return { is: 'waiting', reason: 'app-open' };
  }
  switch (run.phase) {
    case 'waiting':
      return waitingState(run);
    case 'needs-look':
      return { is: 'waiting', reason: 'climber-answer' };
    case 'ready':
      return { is: 'done' };
    case 'failed':
      return { is: 'failed', reason: failedReason(run), isRetryable: around.canRetry };
    case 'stopped':
      return { is: 'stopped' };
    default:
      return { is: 'running' };
  }
}

function titleOf(run: ImportRun, state: TaskState): Words {
  const { videos, match, filing, questions, picked } = run;
  // A repeat was here before, so it is never one of those that are ready.
  const landed = countOf(videos, 'landed');
  const isAsking = state.is === 'waiting' && state.reason === 'climber-answer';
  if (state.is === 'done') {
    return landed === 0 ? importWords('repeats', countOf(videos, 'repeat')) : runWords('onClimbs', { count: landed });
  }
  if (state.is === 'failed') {
    const done = landed + countOf(videos, 'repeat');
    return done ? runWords('stoppedAt', { done, count: Math.max(picked, videos.length) }) : runWords('stoppedNone');
  }
  if (!isAsking) {
    return importWords('title', picked);
  }
  // Also those that were filed and that the check doubts since.
  const needLook = filing.needsLook;
  // One that was here before can wait for the climb that it was picked for. It is not one of those that came in.
  const waitingRepeats = idsOf(videos, 'repeat').filter((id) => match?.needLook.has(id)).length;
  const ready = Math.max(0, landed - (needLook - waitingRepeats));
  if (needLook > 0) {
    return leftOverWords(ready, 'needLook', needLook);
  }
  return questions.length > 0
    ? leftOverWords(ready, 'question', questions.length)
    : leftOverWords(ready, 'leftOut', videos.length - countOf(videos, 'landed', 'repeat'));
}

const KEPT: Tier = { is: 'keeps-going', via: 'system-card' };
const NEEDS_APP: Tier = { is: 'needs-app-open' };

function tierOf(run: ImportRun, state: TaskState, around: RunSurroundings): Tier {
  if (state.is !== 'running') {
    return NEEDS_APP;
  }
  if (isChecking(run)) {
    return around.isKeptRunning ? KEPT : NEEDS_APP;
  }
  return around.importTier;
}

export const runTaskId = ({ id }: Pick<ImportRun, 'id'>) => `video-import:${id}`;

/** Where a tap leads. */
export function importStep(state: TaskState): ImportStep {
  if (state.is === 'done' || state.is === 'failed' || state.is === 'stopped') {
    return 'done';
  }
  return state.is === 'waiting' && state.reason === 'climber-answer' ? 'check' : 'working';
}

export function importRunFacts(run: ImportRun, around: RunSurroundings) {
  const state = stateOf(run, around);
  const isOver = importStep(state) === 'done';
  return {
    id: runTaskId(run),
    kind: 'video-import',
    title: titleOf(run, state),
    progress:
      state.is === 'failed' || state.is === 'stopped'
        ? (around.progressBefore ?? ({ type: 'unknown' } as const))
        : runProgress(run, around.phases, around.inTheAir),
    state,
    tier: tierOf(run, state, around),
    origin: 'user',
    // Nothing came in, so there is nothing to stop until its copies come again.
    canStop: !isOver && run.phase !== 'failed',
    canPause: false,
    // What is in stays, and the rest is still in their photos.
    confirmStop: false,
    // The review can't open by its path: `open` does that. This is only where the videos end up.
    home: { path: '/my-attempts' },
    notifyOnDone: 'when-away',
    // From the journal, so a row that comes back after a restart keeps its place.
    createdAt: run.startedAt,
  } as const;
}

/** Changes with everything that got further, also when it is too little to see. */
export const runMark = ({ phase, progress, videos }: ImportRun, filesMark: string) =>
  JSON.stringify([phase, progress, videos.map(({ state }) => state), filesMark]);
