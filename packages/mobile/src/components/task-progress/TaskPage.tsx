import { memo, type ReactNode } from 'react';
import { useTask } from '../../lib/long-tasks/hooks';
import { TaskPageView } from './TaskPageView';

export type TaskPageProps = { id: string; hero: ReactNode };

/** The page of one task in the registry. Nothing once the task is gone. */
export const TaskPage = memo(function TaskPage({ id, hero }: TaskPageProps) {
  const record = useTask(id);
  return record ? <TaskPageView record={record} hero={hero} /> : null;
});
