// The check of how videos end as a long-running task: one row per run (`attempts/ending-scan-engine.ts`). What it found
// is kept with the videos, but the run is in memory only: after a restart the climber starts a new one, which reads just
// the videos that are left. So no row is saved (`saved-tasks.ts`).
// docs/mobile/long-running-tasks.md has the states and the id.

import type { TaskRecord, TaskState, Words } from '@boardsesh/long-tasks';
import { showReview } from '../../../components/attempts/open-review';
import {
  endingScan,
  type EndingScanRun,
  type EndingScanState,
  type ScanAsker,
} from '../../attempts/ending-scan-engine';
import { scanWork } from '../../background-work/shared-work';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { isScanOfRun, subscribeOwned } from './run-owned-work';

const KIND = 'ending-scan';

export type EndingScanIO = {
  tasks: LongTasks;
  scan: {
    state: () => Pick<EndingScanState, 'run'>;
    subscribe: (listener: () => void) => () => void;
    start: (asker: ScanAsker) => Promise<void>;
    stop: () => void;
    /** Stands still where it is until `start`, which reads no checked video again. */
    setAside: (how: { isPause: boolean }) => void;
    clearRun: () => void;
  };
  /** The system keeps the app running for the check, or was asked to a moment ago. Not whether it could. */
  isKeptRunning: () => boolean;
  onCardChange: (listener: () => void) => () => void;
  /** The review of the videos that are checked. */
  open: () => void;
};

const theApp = (): EndingScanIO => ({
  tasks: longTasks,
  scan: endingScan,
  isKeptRunning: () => scanWork.isOnCard() || scanWork.isBeginning(),
  onCardChange: scanWork.onCardChange,
  open: () => {
    const { archive } = endingScan.state();
    if (archive) {
      showReview(archive, endingScan.hasReview());
    }
  },
});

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

export function endingScanRecord(run: EndingScanRun, isKeptRunning: boolean): TaskRecord {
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
    tier: isKeptRunning ? { is: 'keeps-going', via: 'system-card' } : { is: 'needs-app-open' },
    origin: 'user',
    canStop: !hasEnded,
    canPause: status === 'running',
    // What it found so far stays.
    confirmStop: false,
    // The review can't open by its path: `open` does that. This is only where the videos are.
    home: { path: '/my-attempts' },
    // The app already says it (`notifications/scan-done-notice.ts`).
    notifyOnDone: 'never',
    createdAt: startedAt,
    startedAt: run.resumedAt,
    updatedAt,
    ...(hasEnded && { endedAt: updatedAt }),
  };
}

export function connectEndingScan(io: EndingScanIO = theApp()): () => void {
  const { tasks, scan, open } = io;
  let toldId: string | null = null;

  const stop = () => scan.stop();
  const pause = () => scan.setAside({ isPause: true });
  const clear = () => scan.clearRun();
  const actionsOf = ({ status, asker }: EndingScanRun): RowActions => {
    const goOn = () => void scan.start(asker);
    switch (status) {
      case 'running':
        return { stop, pause, open };
      case 'stopped':
        return { retry: goOn, clear, open };
      case 'done':
        return { clear, open };
      default:
        return { stop, resume: goOn, open };
    }
  };

  const look = () => {
    const { run } = scan.state();
    // A check that is a step of an import is in that import's row (`import-run.ts`).
    const id = run && run.owner === tasks.owner() && !isScanOfRun(run) ? scanTaskId(run) : null;
    if (toldId !== null && toldId !== id) {
      tasks.remove(toldId);
    }
    toldId = id;
    if (run && id !== null) {
      tasks.upsert(endingScanRecord(run, io.isKeptRunning()), actionsOf(run));
    }
  };
  look();
  const leave = [scan.subscribe(look), io.onCardChange(look), subscribeOwned(look), tasks.subscribeOwner(look)];
  return () => leave.forEach((stopHearing) => stopHearing());
}
