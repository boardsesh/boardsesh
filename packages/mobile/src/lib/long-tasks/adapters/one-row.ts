import type { TaskRecord } from '@boardsesh/long-tasks';
import type { LongTasks, RowActions } from '../registry';
import { taskTimes } from './task-times';

/** `createdAt` only from an engine that knows it. */
type Facts = Omit<TaskRecord, 'createdAt' | 'startedAt' | 'updatedAt' | 'endedAt'> &
  Partial<Pick<TaskRecord, 'createdAt'>>;
type Row = { record: TaskRecord; actions: RowActions; mark: string };

/**
 * The one row of an engine that does one run at a time, keeps no times and forgets a run once it is over. The row stays
 * after that, until it is cleared, until the next run, or until its climber signs out.
 */
export function oneRow(tasks: LongTasks, now: () => number) {
  let row: Row | null = null;
  let owner = tasks.owner();
  const show = () => {
    if (row) {
      tasks.upsert(row.record, row.actions);
    }
  };
  const drop = () => {
    if (row) {
      tasks.remove(row.record.id);
      row = null;
    }
  };
  const leaveOwner = tasks.subscribeOwner(() => {
    const nextOwner = tasks.owner();
    if (owner !== null && nextOwner !== owner) {
      row = null;
    }
    owner = nextOwner;
    show();
  });
  return {
    record: (): TaskRecord | null => row?.record ?? null,
    /** `progressMark`: another one means that something came further, also when it is too little to see. */
    tell(facts: Facts, progressMark: string, actions: RowActions): void {
      if (row?.record.id !== facts.id) {
        drop();
      }
      const mark = JSON.stringify([facts.state, progressMark]);
      const times = taskTimes(row?.record, facts.state, now(), mark !== row?.mark);
      row = { record: { ...facts, ...times, createdAt: facts.createdAt ?? times.createdAt }, actions, mark };
      show();
    },
    drop,
    leave: leaveOwner,
  };
}
