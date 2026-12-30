import { homeRow } from '@boardsesh/long-tasks';
import { useTask } from '../../lib/long-tasks/hooks';
import { useHomeTasks } from '../../lib/long-tasks/task-surfaces';
import { useImportCardTaskId } from '../attempts/use-import-run';
import type { RunningNow } from './running-now';
import { useRunningNowOf } from './use-running-now';

/** Home's own row: without the import that Jump back in has a card for, so Home says it once. */
export function useHomeRunningNow(): RunningNow | null {
  const { summary, leadId } = useHomeTasks(useImportCardTaskId());
  return useRunningNowOf(summary, useTask(leadId), homeRow);
}
