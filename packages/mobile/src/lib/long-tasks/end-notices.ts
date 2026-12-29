// Tells a climber who is away that a task ended or needs them. `shouldNotify` has the rules, and this knows when a task
// ended and whether they were there. Only for kinds that have no message of their own yet: the adapter of a kind says
// how it reads and connects it.

import { shouldNotify, taskSection, type TaskKind, type TaskRecord } from '@boardsesh/long-tasks';
import type { LongTasks } from './registry';

export type EndNoticesIO = {
  kind: TaskKind;
  tasks: Pick<LongTasks, 'ids' | 'get' | 'subscribeIds' | 'subscribeTask'>;
  /** In another app, or with the phone locked. */
  isAway: () => boolean;
  mayShow: () => Promise<boolean>;
  /** False when the phone refused it. */
  show: (record: TaskRecord) => Promise<boolean>;
  /** The tasks that were told about, also before a restart. */
  told: { has: (id: string) => boolean; add: (id: string) => void };
};

/** Whether it still gets somewhere without the climber, now or once the app is back. */
const goesOn = ({ state }: TaskRecord): boolean => {
  const section = taskSection(state);
  return section === 'running' || section === 'waiting' || state.is === 'paused';
};

export function connectEndNotices({ kind, tasks, isAway, mayShow, show, told }: EndNoticesIO) {
  const leaves = new Map<string, () => void>();
  /** The tasks that go on, and who waits for them to end. */
  const goingOn = new Map<string, Set<() => void>>();
  const onTheirWay = new Map<string, Promise<void>>();

  const say = async (record: TaskRecord) => {
    // From when they started it: `startedAt` begins anew with the app.
    const { id, createdAt, updatedAt, endedAt = updatedAt } = record;
    const hasPermission = await mayShow();
    // Its record says `never`, which keeps the general message off. This is the one it has instead.
    const question = {
      record: { ...record, notifyOnDone: 'when-away' as const },
      wasAway: true,
      hasPermission,
      durationMs: endedAt - createdAt,
    };
    // They can be back by now, or have cleared it.
    if (shouldNotify(question) && isAway() && tasks.get(id) && !told.has(id) && (await show(record))) {
      told.add(id);
    }
  };

  const look = (id: string) => {
    const record = tasks.get(id);
    if (record && goesOn(record)) {
      if (!goingOn.has(id)) {
        goingOn.set(id, new Set());
      }
      return;
    }
    const waiting = goingOn.get(id);
    goingOn.delete(id);
    // One that was over when it was first seen is no news.
    const isNews = waiting !== undefined && record !== undefined && isAway() && !told.has(id);
    const saying = isNews ? say(record) : Promise.resolve();
    if (isNews) {
      onTheirWay.set(id, saying);
      void saying.finally(() => onTheirWay.delete(id));
    }
    waiting?.forEach((settle) => void saying.then(settle));
  };

  const follow = () => {
    const ids = new Set(tasks.ids().filter((id) => tasks.get(id)?.kind === kind));
    for (const [id, leave] of leaves) {
      if (!ids.has(id)) {
        leave();
        leaves.delete(id);
        look(id);
      }
    }
    for (const id of ids) {
      if (!leaves.has(id)) {
        leaves.set(
          id,
          tasks.subscribeTask(id, () => look(id)),
        );
        look(id);
      }
    }
  };
  follow();
  const leaveIds = tasks.subscribeIds(follow);
  return {
    /** Settles once the task is over and what there is to say about it is on the phone. */
    settled: (id: string): Promise<void> => {
      const waiting = goingOn.get(id);
      return waiting
        ? new Promise((resolve) => {
            waiting.add(resolve);
          })
        : (onTheirWay.get(id) ?? Promise.resolve());
    },
    leave: () => {
      leaveIds();
      leaves.forEach((stopHearing) => stopHearing());
      goingOn.forEach((waiting) => waiting.forEach((settle) => settle()));
      goingOn.clear();
    },
  };
}
