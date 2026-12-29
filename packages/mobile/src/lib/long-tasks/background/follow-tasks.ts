import type { TaskKind } from '@boardsesh/long-tasks';
import type { LongTasks } from '../registry';

/** Hears every change of a task of these kinds, also of one that comes later. */
export function followTasks(
  tasks: Pick<LongTasks, 'ids' | 'get' | 'subscribeIds' | 'subscribeTask'>,
  kinds: ReadonlySet<TaskKind>,
  listener: () => void,
): () => void {
  const leaves = new Map<string, () => void>();
  const follow = () => {
    const ids = new Set(
      tasks.ids().filter((id) => {
        const record = tasks.get(id);
        return record !== undefined && kinds.has(record.kind);
      }),
    );
    for (const [id, leave] of leaves) {
      if (!ids.has(id)) {
        leave();
        leaves.delete(id);
      }
    }
    for (const id of ids) {
      if (!leaves.has(id)) {
        leaves.set(id, tasks.subscribeTask(id, listener));
      }
    }
  };
  follow();
  const leaveIds = tasks.subscribeIds(() => {
    follow();
    listener();
  });
  return () => {
    leaveIds();
    leaves.forEach((leave) => leave());
  };
}
