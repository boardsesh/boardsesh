import { hasEnded, type TaskRecord, type TaskState } from '@boardsesh/long-tasks';

type Times = Pick<TaskRecord, 'createdAt' | 'startedAt' | 'updatedAt' | 'endedAt'>;

/**
 * The times of a task whose engine keeps none, from the row that is there now. They only move when the state does, so
 * a tick that changes nothing is not a change to the registry. A run after one that ended starts over.
 */
export function taskTimes(before: TaskRecord | undefined, state: TaskState, now: number): Times {
  const isEnd = hasEnded(state);
  const wentOn = before !== undefined && (isEnd || !hasEnded(before.state));
  const startedAt = (wentOn ? before.startedAt : undefined) ?? (state.is === 'running' ? now : undefined);
  return {
    createdAt: before?.createdAt ?? now,
    updatedAt: now,
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(isEnd ? { endedAt: (before?.state.is === state.is && before.endedAt) || now } : {}),
  };
}
