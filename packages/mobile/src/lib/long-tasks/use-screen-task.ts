import type { TaskRecord } from '@boardsesh/long-tasks';
import { router, type Href } from 'expo-router';
import { useLayoutEffect, useMemo, useState } from 'react';
import { longTasks } from './registry';
import { createScreenTaskFeed, screenTaskRecord, type ScreenTask } from './screen-task';

const createFeed = () =>
  createScreenTaskFeed({
    tasks: longTasks,
    now: Date.now,
    schedule: (callback, delayMs) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    },
    // The row is only there while its screen is, so there is always one to go back to.
    goBackTo: ({ path, params }) => router.dismissTo({ pathname: path, params } as Href),
  });

/**
 * Puts the work of this screen in the task registry, for as long as the screen is there. The work itself stays in the
 * screen's own hook. Returns the task as `TaskPage` shows it.
 */
export function useScreenTask(task: ScreenTask | null): TaskRecord | null {
  const [feed] = useState(createFeed);
  // Before anything is painted, so the page has its row at once.
  useLayoutEffect(() => {
    feed.tell(task);
  }, [feed, task]);
  useLayoutEffect(() => feed.connect(), [feed]);
  // For a page to go by while the registry doesn't know yet who is signed in.
  return useMemo(() => (task ? screenTaskRecord(task, null, { createdAt: 0, updatedAt: 0 }) : null), [task]);
}
