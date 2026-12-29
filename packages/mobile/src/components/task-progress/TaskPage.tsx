import { memo, useMemo, type ReactNode } from 'react';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { useTask } from '../../lib/long-tasks/hooks';
import { TaskPageView } from './TaskPageView';
import { TellMeRow } from './TellMeRow';
import { useTaskAnnouncements } from './use-task-announcements';

export type TaskPageProps = {
  id: string;
  hero: ReactNode;
  /**
   * What to show while the registry doesn't have the task: before it knows who is signed in, it takes none. For work
   * that a screen waits on, which goes on either way.
   */
  standIn?: TaskRecord;
};

/** The page of one task in the registry. Nothing once the task is gone. */
export const TaskPage = memo(function TaskPage({ id, hero, standIn }: TaskPageProps) {
  const record = useTask(id) ?? standIn;
  useTaskAnnouncements(record);
  const ids = useMemo(() => [id], [id]);
  return record ? <TaskPageView record={record} hero={hero} footer={<TellMeRow ids={ids} />} /> : null;
});
