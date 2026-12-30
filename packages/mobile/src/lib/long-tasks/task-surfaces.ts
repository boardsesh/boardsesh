import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { router, type Href } from 'expo-router';
import {
  leadTaskId,
  taskListItems,
  tasksBesideCard,
  taskSection,
  type TaskListItem,
  type TaskRecord,
  type TaskSummary,
} from '@boardsesh/long-tasks';
import { useTaskIds, useTaskSummary } from './hooks';
import { longTasks, type RowActions } from './registry';

/** What a tap on the row does, or null when the task has no screen of its own. */
export function taskOpenTarget(record: TaskRecord, offered: RowActions): (() => void) | null {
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

const originOfId = (id: string) => longTasks.get(id)?.origin;
const listenForLead = (listener: () => void) => {
  const leaveIds = longTasks.subscribeIds(listener);
  // A tap can make an automatic task the climber's without moving it.
  const leaveSummary = longTasks.subscribeSummary(listener);
  return () => {
    leaveIds();
    leaveSummary();
  };
};
const readLead = () => leadTaskId(longTasks.ids(), originOfId) ?? '';

/** The id of the task the "Running now" row names, or '' with none. */
export function useLeadTaskId(): string {
  return useSyncExternalStore(listenForLead, readLead, readLead);
}

/**
 * What Home's "Running now" row speaks for. `cardTaskId` is the task that has a card of its own on Home, which the row
 * leaves out. Counted anew when the summary changes or a task changes section, so at the summary's own pace.
 */
export function useHomeTasks(cardTaskId: string | null): { summary: TaskSummary; leadId: string } {
  const summary = useTaskSummary();
  const leadId = useLeadTaskId();
  const items = useTaskListItems();
  return useMemo(() => {
    if (cardTaskId === null || !longTasks.get(cardTaskId)) {
      return { summary, leadId };
    }
    const beside = tasksBesideCard(
      longTasks.ids().flatMap((id) => longTasks.get(id) ?? []),
      cardTaskId,
    );
    return { summary: beside.summary, leadId: beside.leadId ?? '' };
    // The list is there to hear of two tasks that trade places, which leaves every count as it was.
  }, [summary, leadId, items, cardTaskId]);
}

/** When the sheet closes. An engine that keeps a finished task is asked to forget it. */
export function clearFinishedTasks(): void {
  for (const id of longTasks.ids()) {
    if (longTasks.get(id)?.state.is !== 'done') {
      continue;
    }
    const { clear, askBeforeClear } = longTasks.actions(id);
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
