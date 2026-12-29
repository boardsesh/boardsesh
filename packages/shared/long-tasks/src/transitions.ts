import type { TaskRecord, TaskState } from './types';

type StateName = TaskState['is'];

/**
 * Which state may follow which:
 *
 *   from \ to | queued | running | waiting | paused | stopped | failed | done
 *   queued    |   –    |   yes   |   yes   |  yes   |   yes   |  yes   | yes
 *   running   |   –    |    –    |   yes   |  yes   |   yes   |  yes   | yes
 *   waiting   |   –    |   yes   |  other  |  yes   |   yes   |  yes   | yes
 *   paused    |  yes   |   yes   |   yes   | other  |   yes   |  yes   | yes
 *   stopped   |  yes   |    –    |    –    |   –    |    –    |   –    |  –
 *   failed    | retry  |    –    |    –    |   –    |    –    |   –    |  –
 *   done      |   –    |    –    |    –    |   –    |    –    |   –    |  –
 *
 * "other": the same state for another reason, such as waiting for signal after waiting for Wi-Fi, or a new number
 * ahead in line. "retry": only when the failure says it can be tried again. A task that ended leaves only through
 * `queued`, so a late tick from the run that ended can't bring it back. A done task stays done: doing it again is a
 * new record.
 */
const NEXT: Readonly<Record<StateName, readonly StateName[]>> = {
  queued: ['running', 'waiting', 'paused', 'stopped', 'failed', 'done'],
  running: ['waiting', 'paused', 'stopped', 'failed', 'done'],
  waiting: ['running', 'waiting', 'paused', 'stopped', 'failed', 'done'],
  paused: ['queued', 'running', 'waiting', 'paused', 'stopped', 'failed', 'done'],
  stopped: ['queued'],
  failed: ['queued'],
  done: [],
};

export type TransitionResult =
  | { readonly isApplied: true; readonly record: TaskRecord }
  | { readonly isApplied: false; readonly record: TaskRecord; readonly reason: 'same-state' | 'not-allowed' };

export function hasEnded(state: TaskState): boolean {
  return state.is === 'done' || state.is === 'failed' || state.is === 'stopped';
}

function isSameState(from: TaskState, to: TaskState): boolean {
  if (from.is === 'waiting' && to.is === 'waiting') {
    return from.reason === to.reason && from.ahead === to.ahead;
  }
  if (from.is === 'paused' && to.is === 'paused') {
    return from.by === to.by;
  }
  return from.is === to.is;
}

/** Whether a task may go from one state to the other. Staying where it is isn't a transition. */
export function canTransition(from: TaskState, to: TaskState): boolean {
  if (isSameState(from, to)) {
    return false;
  }
  if (from.is === 'failed' && !from.isRetryable) {
    return false;
  }
  return NEXT[from.is].includes(to.is);
}

/** The record in its next state with its times stamped. A refused change gives the same record back and says why. */
export function applyTransition(record: TaskRecord, nextState: TaskState, now: number): TransitionResult {
  if (!canTransition(record.state, nextState)) {
    const reason = isSameState(record.state, nextState) ? 'same-state' : 'not-allowed';
    return { isApplied: false, record, reason };
  }
  const { startedAt, endedAt: _endedAt, ...rest } = record;
  // Out of an ended state is a new run: it has not started yet.
  const runStartedAt = hasEnded(record.state)
    ? undefined
    : (startedAt ?? (nextState.is === 'running' ? now : undefined));
  return {
    isApplied: true,
    record: {
      ...rest,
      state: nextState,
      updatedAt: now,
      ...(runStartedAt === undefined ? {} : { startedAt: runStartedAt }),
      ...(hasEnded(nextState) ? { endedAt: now } : {}),
    },
  };
}
