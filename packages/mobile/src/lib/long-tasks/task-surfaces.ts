import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { router, type Href } from 'expo-router';
import {
  taskListItems,
  taskSection,
  type TaskActions,
  type TaskListItem,
  type TaskRecord,
  type Words,
} from '@boardsesh/long-tasks';
import { useTaskIds } from './hooks';
import { longTasks } from './registry';

/** What the adapters' `RowActions` adds to every task's actions. Read by shape, so either order of merge works. */
export type AppRowActions = TaskActions & {
  /** Opens the task's screen, where a path alone can't. It wins over the record's `home`. */
  readonly open?: () => void;
  /** `clear` would throw away work that is nowhere else: ask this first. */
  readonly askBeforeClear?: () => Words;
};

/** What a tap on the row does, or null when the task has no screen of its own. */
export function taskOpenTarget(record: TaskRecord, offered: AppRowActions): (() => void) | null {
  if (offered.open) {
    return offered.open;
  }
  const { path, params } = record.home;
  return path ? () => router.push({ pathname: path, params } as Href) : null;
}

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
    const { clear, askBeforeClear } = longTasks.actions(id) as AppRowActions;
    // Clearing this one throws work away, so only the climber does it.
    if (askBeforeClear) {
      continue;
    }
    if (clear) {
      clear();
    } else {
      longTasks.remove(id);
    }
  }
}
