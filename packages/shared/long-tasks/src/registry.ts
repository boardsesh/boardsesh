import { createListeners, type Listener } from './listeners';
import { isSameData, isSameTask } from './same-task';
import { compareTasks } from './sections';
import { EMPTY_SUMMARY, summarizeTasks, type TaskSummary } from './summary';
import type { TaskActions, TaskRecord } from './types';

/** At most 4 summary notifications a second. */
export const SUMMARY_INTERVAL_MS = 250;

const NO_ACTIONS: TaskActions = {};

export type TaskRegistryOptions = {
  /** Epoch milliseconds. */
  readonly now: () => number;
  /** Runs the callback once after a delay and returns how to call it off. */
  readonly schedule: (callback: () => void, delayMs: number) => () => void;
};

/**
 * Every task there is, for the screens to read. The engines stay the source of truth: an adapter upserts what its
 * engine says. `get`, `ids` and `summary` return the same object until their listeners are told, so each pair works
 * as it is with React's `useSyncExternalStore`.
 */
export function createTaskRegistry({ now, schedule }: TaskRegistryOptions) {
  const records = new Map<string, TaskRecord>();
  const actionsById = new Map<string, TaskActions>();
  const tickTimes = new Map<string, number>();
  const taskListeners = new Map<string, ReturnType<typeof createListeners>>();
  const idListeners = createListeners();
  const summaryListeners = createListeners();
  let orderedIds: readonly string[] = [];
  let currentSummary: TaskSummary = EMPTY_SUMMARY;
  let publishedAt: number | null = null;
  let cancelPublish: (() => void) | null = null;

  const publishSummary = () => {
    const nextSummary = summarizeTasks(records.values());
    if (isSameData(currentSummary, nextSummary)) {
      return;
    }
    currentSummary = nextSummary;
    publishedAt = now();
    summaryListeners.tell();
  };

  const refreshSummary = () => {
    if (cancelPublish) {
      return;
    }
    const wait = publishedAt === null ? 0 : SUMMARY_INTERVAL_MS - (now() - publishedAt);
    if (wait <= 0) {
      publishSummary();
      return;
    }
    // A clock set back would make this long, so it never waits more than one interval.
    cancelPublish = schedule(
      () => {
        cancelPublish = null;
        publishSummary();
      },
      Math.min(wait, SUMMARY_INTERVAL_MS),
    );
  };

  /** Puts the list in order. True when it changed; otherwise the array stays the one it was. */
  const reorder = (): boolean => {
    const nextIds = [...records.values()].sort(compareTasks).map(({ id }) => id);
    if (isSameData(orderedIds, nextIds)) {
      return false;
    }
    orderedIds = Object.freeze(nextIds);
    return true;
  };

  /** Everything is in place before anyone is told, so a listener that reads finds one answer. */
  const tellChanged = (changedIds: readonly string[]) => {
    const isReordered = reorder();
    changedIds.forEach((id) => taskListeners.get(id)?.tell());
    if (isReordered) {
      idListeners.tell();
    }
    refreshSummary();
  };

  const removeAll = (removedIds: readonly string[]) => {
    const known = removedIds.filter((id) => records.delete(id));
    known.forEach((id) => {
      actionsById.delete(id);
      tickTimes.delete(id);
    });
    if (known.length > 0) {
      tellChanged(known);
    }
  };

  return {
    /** Adds a task or takes over what changed. Actions stay as they were when none are given. */
    upsert(record: TaskRecord, actions?: TaskActions): void {
      const { id, updatedAt } = record;
      const before = records.get(id);
      if (actions) {
        actionsById.set(id, actions);
      }
      tickTimes.set(id, Math.max(updatedAt, tickTimes.get(id) ?? updatedAt));
      if (before && isSameTask(before, record)) {
        return;
      }
      records.set(id, record);
      tellChanged([id]);
    },
    remove(id: string): void {
      removeAll([id]);
    },
    get: (id: string): TaskRecord | undefined => records.get(id),
    /** In the order they show: running, waiting, needs a look, finished. */
    ids: (): readonly string[] => orderedIds,
    /** Read when the climber presses, not when the row is drawn: new actions alone tell no listener. */
    actions: (id: string): TaskActions => actionsById.get(id) ?? NO_ACTIONS,
    /** The newest `updatedAt` seen, ticks too small to change the record included. For the card's stall check. */
    tickedAt: (id: string): number | undefined => tickTimes.get(id),
    /** As last published: up to `SUMMARY_INTERVAL_MS` behind the records. */
    summary: (): TaskSummary => currentSummary,
    subscribeIds: (listener: Listener) => idListeners.add(listener),
    subscribeTask(id: string, listener: Listener): () => void {
      const listeners = taskListeners.get(id) ?? createListeners();
      taskListeners.set(id, listeners);
      const leave = listeners.add(listener);
      return () => {
        leave();
        if (listeners.isEmpty() && taskListeners.get(id) === listeners) {
          taskListeners.delete(id);
        }
      };
    },
    subscribeSummary: (listener: Listener) => summaryListeners.add(listener),
    /** Drops one owner's tasks (null: those that belong to nobody), or every task without an owner given. */
    reset(owner?: string | null): void {
      const dropped = [...records.values()].filter((record) => owner === undefined || record.owner === owner);
      removeAll(dropped.map(({ id }) => id));
    },
  };
}

export type TaskRegistry = ReturnType<typeof createTaskRegistry>;
