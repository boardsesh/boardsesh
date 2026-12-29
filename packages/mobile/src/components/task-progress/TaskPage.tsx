import { memo, useMemo, type ReactNode } from 'react';
import { useTask } from '../../lib/long-tasks/hooks';
import { TaskPageView } from './TaskPageView';
import { TellMeRow } from './TellMeRow';

export type TaskPageProps = { id: string; hero: ReactNode };

/** The page of one task in the registry. Nothing once the task is gone. */
export const TaskPage = memo(function TaskPage({ id, hero }: TaskPageProps) {
  const record = useTask(id);
  const ids = useMemo(() => [id], [id]);
  return record ? <TaskPageView record={record} hero={hero} footer={<TellMeRow ids={ids} />} /> : null;
});
