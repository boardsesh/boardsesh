// Counts the tasks in the registry that end, as `Long Task Ended`. The notices about them are `notices/`. One subscription per task, so a change costs the same however
// many there are. With `long-tasks` off it does not listen at all.

import type { TaskRecord } from '@boardsesh/long-tasks';
import { AppState } from 'react-native';
import { track } from '../analytics';
import { observeTask, type TaskRun } from './ended-task-event';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks, type LongTasks } from './registry';

export type CountEndedTasksIO = {
  tasks: Pick<LongTasks, 'get' | 'ids' | 'subscribeIds' | 'subscribeTask'>;
  isOn: () => boolean;
  isAway: () => boolean;
  /** Told when the app goes to the background. */
  onAway: (listener: () => void) => () => void;
  send: (name: string, properties: Record<string, string | number | boolean>) => void;
  now: () => number;
};

const theApp = (): CountEndedTasksIO => ({
  tasks: longTasks,
  isOn: isLongTasksOn,
  isAway: () => AppState.currentState === 'background',
  onAway: (listener) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        listener();
      }
    });
    return () => subscription.remove();
  },
  send: track,
  now: Date.now,
});

type Followed = { record: TaskRecord | undefined; run: TaskRun | null; leave: () => void };

export function countEndedTasks(io: CountEndedTasksIO = theApp()): () => void {
  if (!io.isOn()) {
    return () => {};
  }
  const { tasks } = io;
  const followed = new Map<string, Followed>();

  const look = (id: string, entry: Followed) => {
    const next = tasks.get(id);
    const { run, event } = observeTask(entry.run, entry.record, next, { isAway: io.isAway(), now: io.now() });
    entry.record = next;
    entry.run = run;
    if (!next) {
      entry.leave();
      followed.delete(id);
    }
    if (event) {
      io.send(event.name, event.properties);
    }
  };

  const followNew = () => {
    for (const id of tasks.ids()) {
      if (!followed.has(id)) {
        const entry: Followed = { record: undefined, run: null, leave: () => {} };
        followed.set(id, entry);
        entry.leave = tasks.subscribeTask(id, () => look(id, entry));
        look(id, entry);
      }
    }
  };

  const leaveIds = tasks.subscribeIds(followNew);
  const leaveAway = io.onAway(() => {
    for (const entry of followed.values()) {
      if (entry.run) {
        entry.run = { ...entry.run, wasAway: true };
      }
    }
  });
  followNew();
  return () => {
    leaveIds();
    leaveAway();
    followed.forEach(({ leave }) => leave());
    followed.clear();
  };
}
