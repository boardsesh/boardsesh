// When `Long Task Ended` is sent, decided from a task's record before and after a change. No I/O: the counter
// (`count-ended-tasks.ts`) holds what is carried from one change to the next.
// docs/mobile/long-running-tasks.md#analytics has the rule and the props.

import { longTaskEnded, type LongTaskVia } from '@boardsesh/analytics';
import { hasEnded, type TaskRecord } from '@boardsesh/long-tasks';

/** What is remembered about one run of a task while it has not ended. */
export type TaskRun = {
  readonly since: number;
  readonly via: LongTaskVia | null;
  readonly wasAway: boolean;
  readonly pausedBySystem: boolean;
  readonly waited: boolean;
};

export type Moment = {
  /** The app is in the background. */
  readonly isAway: boolean;
  /** Epoch milliseconds. */
  readonly now: number;
};

export type Observed = {
  /** Null once the task ended or left, and for one that was first seen ended. */
  readonly run: TaskRun | null;
  readonly event: ReturnType<typeof longTaskEnded<TaskRecord['kind']>> | null;
};

const NOTHING: Observed = { run: null, event: null };

/**
 * One change of one task. An event comes only when a task that was seen at work ends. So a row restored from disk, one
 * told again after its owner changed, a new reason on a failed row and a cleared row say nothing, and a retry says
 * something once it ends again.
 */
export function observeTask(
  run: TaskRun | null,
  previous: TaskRecord | undefined,
  next: TaskRecord | undefined,
  { isAway, now }: Moment,
): Observed {
  if (!next) {
    return NOTHING;
  }
  const { state, tier, owner, kind, origin } = next;
  // Some ids name no account (`logbook-import:<brand>`), so a run never carries over to another one.
  const current = previous?.owner === owner ? run : null;
  // `hasEnded` spelled out, so the outcome is typed.
  if (state.is === 'done' || state.is === 'failed' || state.is === 'stopped') {
    if (!current) {
      return NOTHING;
    }
    const event = longTaskEnded({
      kind,
      outcome: state.is,
      durationMs: (next.endedAt ?? now) - current.since,
      via: current.via,
      wasAway: current.wasAway || isAway,
      endedAway: isAway,
      pausedBySystem: current.pausedBySystem,
      waited: current.waited,
      origin,
    });
    return { run: null, event };
  }
  // A run that follows an ended one (a retry) keeps the row's `createdAt`, so that says nothing about this run.
  const isRunAfterEnd = previous !== undefined && hasEnded(previous.state);
  return {
    run: {
      since: current?.since ?? next.startedAt ?? (isRunAfterEnd ? next.updatedAt : next.createdAt),
      // The newest thing that kept it going. The record at the end has often let go of it already.
      via: tier.is === 'keeps-going' ? tier.via : (current?.via ?? null),
      wasAway: (current?.wasAway ?? false) || isAway,
      pausedBySystem:
        (current?.pausedBySystem ?? false) ||
        (state.is === 'paused' && state.by === 'system') ||
        // Work that broke off with the app away waits for it, and nobody has to press anything.
        (state.is === 'waiting' && state.reason === 'app-open'),
      waited:
        (current?.waited ?? false) ||
        (state.is === 'waiting' && (state.reason === 'wifi' || state.reason === 'signal')),
    },
    event: null,
  };
}
