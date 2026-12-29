import type { TaskRecord } from '../types';

export const words = (key: string) => ({ namespace: 'common', key });

export function task(id: string, changes: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    kind: 'video-post',
    owner: 'climber-1',
    title: words('longTasks.posting'),
    progress: { type: 'fraction', fraction: 0 },
    state: { is: 'running' },
    tier: { is: 'keeps-going', via: 'system-card' },
    origin: 'user',
    canStop: true,
    canPause: false,
    confirmStop: false,
    home: { path: '/you' },
    notifyOnDone: 'when-away',
    createdAt: 1_000,
    updatedAt: 1_000,
    ...changes,
  };
}

export const fraction = (value: number) => ({ type: 'fraction', fraction: value }) as const;

/** A clock and timer the test moves by hand. */
export function fakeClock(startsAt = 1_000_000) {
  let time = startsAt;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    now: () => time,
    schedule: (callback: () => void, delayMs: number) => {
      const timerId = nextId;
      nextId += 1;
      timers.set(timerId, { at: time + delayMs, callback });
      return () => {
        timers.delete(timerId);
      };
    },
    /** Moves the clock without running timers, as a changed system time does. */
    setBack: (milliseconds: number) => {
      time -= milliseconds;
      timers.forEach((timer) => {
        timer.at -= milliseconds;
      });
    },
    advance: (milliseconds: number) => {
      const until = time + milliseconds;
      for (;;) {
        const due = [...timers]
          .filter(([, { at }]) => at <= until)
          .sort((first, second) => first[1].at - second[1].at)[0];
        if (!due) {
          break;
        }
        const [timerId, { at, callback }] = due;
        timers.delete(timerId);
        time = at;
        callback();
      }
      time = until;
    },
    pendingTimers: () => timers.size,
  };
}
