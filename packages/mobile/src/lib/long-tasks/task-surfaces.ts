import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { taskListItems, taskSection, type TaskListItem } from '@boardsesh/long-tasks';
import { useTaskIds } from './hooks';
import { longTasks } from './registry';

const sectionOfId = (id: string) => {
  const record = longTasks.get(id);
  return record ? taskSection(record.state) : undefined;
};

/**
 * The activity sheet's list. A task can change section without moving, so this
 * listens to every task but changes only when a section does: a tick draws no
 * list, only its row.
 */
export function useTaskListItems(): readonly TaskListItem[] {
  const ids = useTaskIds();
  const subscribe = useCallback(
    (listener: () => void) => {
      const leaves = ids.map((id) => longTasks.subscribeTask(id, listener));
      return () => leaves.forEach((leave) => leave());
    },
    [ids],
  );
  const read = () => ids.map(sectionOfId).join(',');
  const sections = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => taskListItems(ids, sectionOfId), [ids, sections]);
}

/** When the sheet closes. An engine that keeps a finished task is asked to forget it. */
export function clearFinishedTasks(): void {
  for (const id of longTasks.ids()) {
    if (longTasks.get(id)?.state.is !== 'done') {
      continue;
    }
    const { clear } = longTasks.actions(id);
    if (clear) {
      clear();
    } else {
      longTasks.remove(id);
    }
  }
}
