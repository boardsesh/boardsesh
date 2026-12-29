import type { TaskRecord, TaskState } from './types';

/** The four groups of the activity sheet, in the order they show. */
export type TaskSection = 'running' | 'waiting' | 'needs-look' | 'finished';

const SECTION_ORDER: readonly TaskSection[] = ['running', 'waiting', 'needs-look', 'finished'];

/**
 * A task that waits for the climber's answer, or that the system or heat paused, goes nowhere until they open the app,
 * so it needs a look like one that failed. One they paused themselves only waits.
 */
export function taskSection(state: TaskState): TaskSection {
  switch (state.is) {
    case 'running':
      return 'running';
    case 'waiting':
      return state.reason === 'climber-answer' ? 'needs-look' : 'waiting';
    case 'paused':
      return state.by === 'user' ? 'waiting' : 'needs-look';
    case 'queued':
      return 'waiting';
    case 'stopped':
    case 'failed':
      return 'needs-look';
    case 'done':
      return 'finished';
  }
}

const sortTime = ({ state, startedAt, createdAt }: TaskRecord) =>
  state.is === 'running' ? (startedAt ?? createdAt) : createdAt;

/**
 * Running first by when each started, then the other sections, oldest first. In each section what the climber asked for
 * comes before automatic work, so a surface that names the first task names one of theirs. The id settles a tie, so a tick never
 * moves a row.
 */
export function compareTasks(first: TaskRecord, second: TaskRecord): number {
  const bySection = SECTION_ORDER.indexOf(taskSection(first.state)) - SECTION_ORDER.indexOf(taskSection(second.state));
  if (bySection !== 0) {
    return bySection;
  }
  if (first.origin !== second.origin) {
    return first.origin === 'user' ? -1 : 1;
  }
  const byTime = sortTime(first) - sortTime(second);
  if (byTime !== 0) {
    return byTime;
  }
  if (first.id === second.id) {
    return 0;
  }
  return first.id < second.id ? -1 : 1;
}
