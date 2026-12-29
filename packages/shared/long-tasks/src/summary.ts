import { floorPercent, progressFraction } from './progress';
import { taskSection } from './sections';
import type { TaskRecord, TaskState } from './types';

/** Everything the climber has going in one line, for the surface that shows on every screen. */
export type TaskSummary = {
  readonly runningCount: number;
  readonly waitingCount: number;
  /**
   * Those of the running and waiting that run on the server (`tier.via: 'server'`). They can take days, so the Home tab
   * leaves them out; the "Running now" row and the sheet don't.
   */
  readonly serverRunningCount: number;
  readonly serverWaitingCount: number;
  /** Everything that needs a look, whoever started it. */
  readonly needsLookCount: number;
  /** How many of the climber's own they stopped. No surface warns about these: it was their own tap. */
  readonly stoppedCount: number;
  /**
   * Those of `needsLookCount` that nobody asked for. The activity sheet and the Settings row show them. The Home tab and
   * Home's row don't (`warningCount`).
   */
  readonly automaticNeedsLookCount: number;
  /** The state that most needs the climber, of the tasks they asked for. Null with none. */
  readonly worst: TaskState['is'] | null;
  /**
   * The mean of the running and waiting tasks that know how far they are, 99 at most. Null when none does. Server tasks
   * count only when nothing else is at work.
   */
  readonly percent: number | null;
};

export const EMPTY_SUMMARY: TaskSummary = {
  runningCount: 0,
  waitingCount: 0,
  serverRunningCount: 0,
  serverWaitingCount: 0,
  needsLookCount: 0,
  stoppedCount: 0,
  automaticNeedsLookCount: 0,
  worst: null,
  percent: null,
};

const WORST_FIRST: readonly TaskState['is'][] = ['failed', 'stopped', 'paused', 'waiting', 'queued', 'running', 'done'];

function meanPercent(all: readonly (number | null)[]): number | null {
  const fractions = all.filter((fraction) => fraction !== null);
  const mean = fractions.reduce((sum, fraction) => sum + fraction, 0) / fractions.length;
  return fractions.length === 0 ? null : Math.min(99, floorPercent(mean));
}

/** Lower is worse. Waiting for the climber's answer comes right after a failure or a stop. */
const rankOf = (state: TaskState) =>
  state.is === 'waiting' && taskSection(state) === 'needs-look' ? 1.5 : WORST_FIRST.indexOf(state.is);

/**
 * Automatic work isn't counted as something the climber has going, because nobody asked for it. One that needs a look is
 * counted all the same, and counted apart: work that fails must not do so unseen, but it is no warning about their own.
 * A failure that its own screen shows (`ownsFailure`) is left out altogether.
 */
export function summarizeTasks(records: Iterable<TaskRecord>): TaskSummary {
  const counts = { running: 0, waiting: 0, 'needs-look': 0, finished: 0 };
  const server = { running: 0, waiting: 0 };
  let automaticNeedsLookCount = 0;
  let worst: TaskState | null = null;
  let stoppedCount = 0;
  const local: (number | null)[] = [];
  const remote: (number | null)[] = [];
  for (const { state, progress, tier, origin, ownsFailure } of records) {
    if (ownsFailure && state.is === 'failed') {
      continue;
    }
    const section = taskSection(state);
    if (origin === 'automatic') {
      automaticNeedsLookCount += section === 'needs-look' ? 1 : 0;
      continue;
    }
    counts[section] += 1;
    stoppedCount += state.is === 'stopped' ? 1 : 0;
    worst = worst === null || rankOf(state) < rankOf(worst) ? state : worst;
    if (section !== 'running' && section !== 'waiting') {
      continue;
    }
    const isOnServer = tier.is === 'keeps-going' && tier.via === 'server';
    server[section] += isOnServer ? 1 : 0;
    (isOnServer ? remote : local).push(progressFraction(progress));
  }
  return {
    runningCount: counts.running,
    waitingCount: counts.waiting,
    serverRunningCount: server.running,
    serverWaitingCount: server.waiting,
    stoppedCount,
    needsLookCount: counts['needs-look'] + automaticNeedsLookCount,
    automaticNeedsLookCount,
    worst: worst?.is ?? null,
    percent: meanPercent(local.length > 0 ? local : remote),
  };
}
