import { floorPercent, progressFraction } from './progress';
import { taskSection } from './sections';
import type { TaskRecord, TaskState } from './types';

/** Everything at work in one line, for the surface that shows on every screen. */
export type TaskSummary = {
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly needsLookCount: number;
  /** The state that most needs the climber, of all tasks. Null with no tasks. */
  readonly worst: TaskState['is'] | null;
  /** The mean of the running and waiting tasks that know how far they are, 99 at most. Null when none does. */
  readonly percent: number | null;
};

export const EMPTY_SUMMARY: TaskSummary = {
  runningCount: 0,
  waitingCount: 0,
  needsLookCount: 0,
  worst: null,
  percent: null,
};

const WORST_FIRST: readonly TaskState['is'][] = ['failed', 'stopped', 'paused', 'waiting', 'queued', 'running', 'done'];

/** Lower is worse. Waiting for the climber's answer comes right after a failure or a stop. */
const rankOf = (state: TaskState) =>
  state.is === 'waiting' && taskSection(state) === 'needs-look' ? 1.5 : WORST_FIRST.indexOf(state.is);

export function summarizeTasks(records: Iterable<TaskRecord>): TaskSummary {
  const counts = { running: 0, waiting: 0, 'needs-look': 0, finished: 0 };
  let worst: TaskState | null = null;
  const fractions: number[] = [];
  for (const { state, progress } of records) {
    const section = taskSection(state);
    counts[section] += 1;
    worst = worst === null || rankOf(state) < rankOf(worst) ? state : worst;
    const fraction = section === 'running' || section === 'waiting' ? progressFraction(progress) : null;
    if (fraction !== null) {
      fractions.push(fraction);
    }
  }
  const mean = fractions.reduce((sum, fraction) => sum + fraction, 0) / fractions.length;
  return {
    runningCount: counts.running,
    waitingCount: counts.waiting,
    needsLookCount: counts['needs-look'],
    worst: worst?.is ?? null,
    percent: fractions.length === 0 ? null : Math.min(99, floorPercent(mean)),
  };
}
