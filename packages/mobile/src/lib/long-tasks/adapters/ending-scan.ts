// The check of how videos end as a long-running task: one row per run (`attempts/ending-scan-engine.ts`). What it found
// is in memory only, so there is nothing to go on with after a restart and no row comes back.
// docs/mobile/long-running-tasks.md has the states and the id.

import type { TaskActions, TaskRecord, TaskState, Words } from '@boardsesh/long-tasks';
import { endingScan, type EndingScanRun, type EndingScanState } from '../../attempts/ending-scan-engine';
import { scanWork } from '../../background-work/shared-work';
import { longTasks, type LongTasks } from '../registry';

const KIND = 'ending-scan';

export type EndingScanIO = {
  tasks: LongTasks;
  scan: {
    state: () => Pick<EndingScanState, 'run'>;
    subscribe: (listener: () => void) => () => void;
    start: () => Promise<void>;
    stop: () => void;
    clearRun: () => void;
  };
  /** The system can keep the app running for the check. */
  canKeepRunning: () => boolean;
};

const theApp = (): EndingScanIO => ({ tasks: longTasks, scan: endingScan, canKeepRunning: scanWork.isAvailable });

const words = (key: string, count?: number): Words => ({
  namespace: 'video',
  key,
  ...(count !== undefined && { params: { count } }),
});

function stateOf({ status, checked }: EndingScanRun): TaskState {
  switch (status) {
    case 'running':
      return { is: 'running' };
    case 'cooling':
      return { is: 'paused', by: 'heat' };
    case 'interrupted':
      return { is: 'paused', by: 'system' };
    case 'set-aside':
      return { is: 'paused', by: 'user' };
    case 'stopped':
      return { is: 'stopped' };
    case 'done':
      return { is: 'done', result: words('bulk.noticeChecked', checked) };
  }
}

export const scanTaskId = ({ id }: Pick<EndingScanRun, 'id'>) => `${KIND}:${id}`;

export function endingScanRecord(run: EndingScanRun, canKeepRunning: boolean): TaskRecord {
  const { owner, status, checked, total, likely, startedAt, updatedAt } = run;
  const hasEnded = status === 'stopped' || status === 'done';
  return {
    id: scanTaskId(run),
    kind: KIND,
    owner,
    title: words('bulk.cardTitle'),
    ...(status === 'done' && likely > 0 && { subtitle: words('bulk.watchSends', likely) }),
    progress: { type: 'units', done: checked, total, unit: 'videos' },
    state: stateOf(run),
    tier: canKeepRunning ? { is: 'keeps-going', via: 'system-card' } : { is: 'needs-app-open' },
    origin: 'user',
    canStop: !hasEnded,
    // The check has no pause of its own, only Stop and a way to go on.
    canPause: false,
    // What it found so far stays.
    confirmStop: false,
    home: { path: '/review-videos' },
    notifyOnDone: 'when-away',
    createdAt: startedAt,
    startedAt: run.resumedAt,
    updatedAt,
    ...(hasEnded && { endedAt: updatedAt }),
  };
}

export function connectEndingScan(io: EndingScanIO = theApp()): () => void {
  const { tasks, scan } = io;
  let toldId: string | null = null;

  const goOn = () => void scan.start();
  const stop = () => scan.stop();
  const clear = () => scan.clearRun();
  const actionsOf = ({ status }: EndingScanRun): TaskActions => {
    switch (status) {
      case 'running':
        return { stop };
      case 'stopped':
        return { retry: goOn, clear };
      case 'done':
        return { clear };
      default:
        return { stop, resume: goOn };
    }
  };

  const look = () => {
    const { run } = scan.state();
    const id = run && run.owner === tasks.owner() ? scanTaskId(run) : null;
    if (toldId !== null && toldId !== id) {
      tasks.remove(toldId);
    }
    toldId = id;
    if (run && id !== null) {
      tasks.upsert(endingScanRecord(run, io.canKeepRunning()), actionsOf(run));
    }
  };
  /** The account changed: its rows from an earlier run of the app came back, and no check goes with them. */
  const lookAgain = () => {
    look();
    tasks.dropUnclaimed(KIND, toldId === null ? [] : [toldId]);
  };
  lookAgain();
  const leaveScan = scan.subscribe(look);
  const leaveOwner = tasks.subscribeOwner(lookAgain);
  return () => {
    leaveScan();
    leaveOwner();
  };
}
