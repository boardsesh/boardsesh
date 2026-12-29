import { hasEnded, shouldNotify, type TaskRecord } from '@boardsesh/long-tasks';
import type { LongTasks } from '../registry';

export type EndedTasksIO = {
  tasks: Pick<LongTasks, 'ids' | 'get' | 'subscribeIds' | 'subscribeTask'>;
  /** In another app or locked. */
  isAway: () => boolean;
  /** Reads what the phone allows, and never asks for it. */
  hasPermission: () => Promise<boolean>;
  say: (record: TaskRecord, how: 'success' | 'failure') => void;
};

const durationOf = ({ createdAt, startedAt, updatedAt, endedAt }: TaskRecord) =>
  (endedAt ?? updatedAt) - (startedAt ?? createdAt);

/**
 * Says once how a task ended with the climber away. `shouldNotify` decides, from how things were when it ended.
 *
 * Only a task that was seen at work here: a row that came back after a restart, or was over at the first look, is no
 * news. One message per task until it is at work with the climber back in the app, so an engine that tries again by
 * itself says nothing twice.
 */
export function watchEndedTasks({ tasks, isAway, hasPermission, say }: EndedTasksIO): () => void {
  const atWork = new Set<string>();
  const said = new Set<string>();
  const watched = new Map<string, () => void>();
  let hasLeft = false;

  const decide = async (record: TaskRecord, wasAway: boolean) => {
    if (!wasAway || said.has(record.id)) {
      return;
    }
    const isAllowed = await hasPermission();
    const how = shouldNotify({ record, wasAway, hasPermission: isAllowed, durationMs: durationOf(record) });
    // Looked at again: it can have ended twice while the phone was asked.
    if (how !== null && !hasLeft && !said.has(record.id)) {
      said.add(record.id);
      say(record, how);
    }
  };

  const look = (id: string) => {
    const record = tasks.get(id);
    if (!record) {
      return;
    }
    if (!hasEnded(record.state)) {
      atWork.add(id);
      if (!isAway()) {
        said.delete(id);
      }
    } else if (atWork.delete(id)) {
      void decide(record, isAway());
    }
  };

  const follow = () => {
    const ids = new Set(tasks.ids());
    for (const [id, leave] of watched) {
      if (!ids.has(id)) {
        leave();
        watched.delete(id);
        atWork.delete(id);
      }
    }
    for (const id of ids) {
      if (!watched.has(id)) {
        watched.set(
          id,
          tasks.subscribeTask(id, () => look(id)),
        );
        look(id);
      }
    }
  };
  follow();
  const leaveIds = tasks.subscribeIds(follow);
  return () => {
    hasLeft = true;
    leaveIds();
    watched.forEach((leave) => leave());
    watched.clear();
  };
}
