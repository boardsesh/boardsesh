import { hasEnded, shouldNotify, type TaskKind, type TaskRecord } from '@boardsesh/long-tasks';
import type { LongTasks } from '../registry';

export type EndedTasksIO = {
  tasks: Pick<LongTasks, 'ids' | 'get' | 'subscribeIds' | 'subscribeTask'>;
  /** In another app or locked. */
  isAway: () => boolean;
  /** What the phone allowed at the last look (`notice-permission.ts`). Never asks for it. */
  hasPermission: () => boolean;
  /** Its kind tells how it ended itself: `own-notice.ts`. */
  hasOwnNotice: (kind: TaskKind) => boolean;
  say: (record: TaskRecord, how: 'success' | 'failure') => void;
  /** What was said about a failure is no longer so. */
  takeBack: (id: string) => void;
};

const durationOf = ({ createdAt, startedAt, updatedAt, endedAt }: TaskRecord) =>
  (endedAt ?? updatedAt) - (startedAt ?? createdAt);

/**
 * Says once how a task ended with the climber away. `shouldNotify` decides.
 *
 * All of it happens in the call that tells of the end. iOS can suspend the app at any wait, and a message that goes
 * out after one would show over the app once they are back.
 *
 * Only a task that was seen at work here: a row that came back after a restart, or was over at the first look, is no
 * news. One message per task until it is at work with the climber back in the app, so an engine that tries again by
 * itself says nothing twice. The one exception: it went well after a failure that the phone still shows.
 */
export function watchEndedTasks({
  tasks,
  isAway,
  hasPermission,
  hasOwnNotice,
  say,
  takeBack,
}: EndedTasksIO): () => void {
  const atWork = new Set<string>();
  const said = new Set<string>();
  /** Told as failed, and nothing since that says otherwise. */
  const failuresUp = new Set<string>();
  const watched = new Map<string, () => void>();

  const decide = (record: TaskRecord) => {
    const { id, kind, state } = record;
    const isFailureUp = failuresUp.has(id);
    const how = hasOwnNotice(kind)
      ? null
      : shouldNotify({
          record,
          wasAway: isAway(),
          hasPermission: hasPermission(),
          durationMs: durationOf(record),
          isFailureUp,
        });
    if (how === 'failure' && !said.has(id)) {
      said.add(id);
      failuresUp.add(id);
      say(record, how);
    } else if (how === 'success' && (isFailureUp || !said.has(id))) {
      said.add(id);
      failuresUp.delete(id);
      say(record, how);
    } else if (state.is === 'done' && failuresUp.delete(id)) {
      // A push tells that it went well, or they saw it themselves.
      takeBack(id);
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
      decide(record);
    }
  };

  const forget = (id: string) => {
    watched.get(id)?.();
    watched.delete(id);
    atWork.delete(id);
    said.delete(id);
    // A job that went through after all takes its failed row away, and a tap would find nothing.
    if (failuresUp.delete(id)) {
      takeBack(id);
    }
  };

  const follow = () => {
    const ids = new Set(tasks.ids());
    [...watched.keys()].filter((id) => !ids.has(id)).forEach(forget);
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
    leaveIds();
    watched.forEach((leave) => leave());
    watched.clear();
  };
}
