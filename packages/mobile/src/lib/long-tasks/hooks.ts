import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { TaskRecord, TaskSummary } from '@boardsesh/long-tasks';
import { longTasks, type ActionName, type RowActions } from './registry';

// Each hook hears only its own part, so a tick of one task draws that task's row and nothing else. No context: the
// registry is there before the first provider is.

/** Every task, in the order they show. The same array until one is added, removed or moves. */
export function useTaskIds(): readonly string[] {
  return useSyncExternalStore(longTasks.subscribeIds, longTasks.ids, longTasks.ids);
}

/** Undefined once the task is gone: a list hears of it a moment later than its row. */
export function useTask(id: string): TaskRecord | undefined {
  const subscribe = useCallback((listener: () => void) => longTasks.subscribeTask(id, listener), [id]);
  const read = () => longTasks.get(id);
  return useSyncExternalStore(subscribe, read, read);
}

/** Everything at work in one line. At most 4 new ones a second. */
export function useTaskSummary(): TaskSummary {
  return useSyncExternalStore(longTasks.subscribeSummary, longTasks.summary, longTasks.summary);
}

/**
 * What the climber can do to this task. A key is there only while the engine offers that action. The functions stay
 * the same while the engine hands over new ones, and a press calls the newest.
 */
export function useTaskActions(id: string): RowActions {
  const read = () => longTasks.actionNames(id);
  const names = useSyncExternalStore(longTasks.subscribeActions, read, read);
  return useMemo(() => {
    const offered = names === '' ? [] : (names.split(',') as ActionName[]);
    return Object.fromEntries(offered.map((name) => [name, () => longTasks.actions(id)[name]?.()]));
  }, [id, names]);
}
