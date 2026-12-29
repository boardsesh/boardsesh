import { longTasks } from '../registry';

/**
 * Runs the task's own `open`, for one whose screen a path can't reach. False when it has none, or the app has started
 * again since: then its `home` has to do.
 */
export function openEndedTask(taskId: string): boolean {
  const { open } = longTasks.actions(taskId);
  open?.();
  return open !== undefined;
}
