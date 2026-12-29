// How a long-running task ended (mobile, docs/mobile/long-running-tasks.md#analytics). One event per run of a task,
// to see whether tasks finish and whether they go on with the app away. Every prop is a closed union, a boolean or a
// bucket. Never an id, a title, a file, a board, a wall or the words of an error.
//
// Kept out of SHARED_EVENTS: www has no long-running tasks.

export const LONG_TASK_EVENTS = {
  Ended: 'Long Task Ended',
} as const;

export type LongTaskOutcome = 'done' | 'failed' | 'stopped';
export type LongTaskVia = 'system-card' | 'foreground-service' | 'system-transfer' | 'server';

/** The lower bounds of the duration buckets, in seconds. */
export const LONG_TASK_DURATION_BUCKETS_S = [0, 5, 15, 30, 60, 120, 300, 600, 1800, 3600, 10_800] as const;

const durationBucket = (durationMs: number): number => {
  const seconds = durationMs / 1000;
  // A clock set back gives less than nothing: that counts as no time.
  return LONG_TASK_DURATION_BUCKETS_S.reduce<number>((bucket, floor) => (seconds >= floor ? floor : bucket), 0);
};

export function longTaskEnded<Kind extends string>(task: {
  kind: Kind;
  outcome: LongTaskOutcome;
  durationMs: number;
  /** What kept it going with the app closed. Null when it needed the app open all along. */
  via: LongTaskVia | null;
  wasAway: boolean;
  endedAway: boolean;
  pausedBySystem: boolean;
  waited: boolean;
  origin: 'user' | 'automatic';
}) {
  return {
    name: LONG_TASK_EVENTS.Ended,
    properties: {
      kind: task.kind,
      outcome: task.outcome,
      duration_s: durationBucket(task.durationMs),
      tier: task.via === null ? ('needs-app-open' as const) : ('keeps-going' as const),
      ...(task.via !== null && { via: task.via }),
      was_away: task.wasAway,
      ended_away: task.endedAway,
      paused_by_system: task.pausedBySystem,
      waited: task.waited,
      origin: task.origin,
    },
  };
}
