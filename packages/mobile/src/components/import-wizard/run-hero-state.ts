import { progressFraction, taskLook, type TaskRecord } from '@boardsesh/long-tasks';
import type { CheckPass } from '../../lib/attempts/check-questions/types';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import { importStep } from '../../lib/long-tasks/adapters/import-run-record';
import type { ImportStep } from '../attempts/open-review';
import type { HomeImportProgress, HomeImportState } from '../home/jump-back-in/home-import-state';
import { taskStateLook } from '../task-progress/task-state-look';

type Pass = Pick<CheckPass, 'skipped' | 'leftOut'> | null;
const isPassedBy = (pass: Pass, id: string) => pass !== null && (pass.skipped.has(id) || pass.leftOut.has(id));

/**
 * The videos of the run that still have a question. One that they skipped or left out has none, and stays in
 * `needLook`. The matches are only good to count once all of the logbook was read (`RunMatch`).
 */
export const openVideoIds = ({ match }: Pick<ImportRun, 'match'>, pass: Pass): string[] =>
  match?.isLogbookKnown ? [...match.needLook].filter((id) => !isPassedBy(pass, id)) : [];

/**
 * What waits next to that: from earlier imports, or from this one once it was stopped, as it files nothing any more.
 * The rest of this one is with the run, so a video that is being filed is never counted here for a moment.
 */
export function otherVideoIds(run: ImportRun, waiting: readonly { id: string }[], pass: Pass): string[] {
  const ofRun = new Set(run.phase === 'stopped' ? [] : idsToSort(run));
  return waiting.flatMap(({ id }) => (ofRun.has(id) || isPassedBy(pass, id) ? [] : [id]));
}

/** The videos that have a climb or were left out, out of all of them. Null with none, as an empty bar says nothing. */
function settledProgress({ videos }: ImportRun): HomeImportProgress | null {
  const settled = videos.filter(({ state, provenance }) => state === 'repeat' || provenance !== null).length;
  return settled ? { fraction: settled / videos.length, tone: 'active' } : null;
}

type Around = {
  /** Its task with the words of that. Undefined once it was cleared, which happens to a finished one with the sheet. */
  task: { record: TaskRecord; title: string; status: string; canRetry: boolean } | undefined;
  openCount: number;
  /** Null while what waits is being read. */
  otherCount: number | null;
};
export type RunHeroPlan =
  /** `opens` is `waiting` for all that waits, whichever import it is from. */
  | { state: HomeImportState; opens: ImportStep | 'waiting' }
  /** What it saved, with the sends to post. */
  | 'done'
  /** Nothing to say, or not known yet. */
  | null;

/** What Home says about a run: its questions first, then all that waits, then what came of it. */
export function runHeroPlan(run: ImportRun, { task, openCount, otherCount }: Around): RunHeroPlan {
  const working = task && importStep(task.record.state) === 'working' ? workingState(task) : null;
  // Questions can be answered while it still checks how the videos end.
  if (openCount > 0 && run.phase !== 'stopped') {
    return {
      state: {
        kind: 'look',
        count: openCount,
        filed: run.filing.autoFiled,
        status: working?.status ?? null,
        progress: working?.progress ?? settledProgress(run),
      },
      opens: 'check',
    };
  }
  if (working) {
    return { state: working, opens: 'working' };
  }
  if (task && run.questions.length > 0) {
    return { state: { kind: 'question', title: task.title }, opens: 'check' };
  }
  const ended = task ? endedPlan(task) : null;
  if (run.phase === 'failed' && ended) {
    return ended;
  }
  if (otherCount === null) {
    return null;
  }
  if (otherCount > 0) {
    return { state: { kind: 'look', count: otherCount, filed: 0, status: null, progress: null }, opens: 'waiting' };
  }
  return run.phase === 'stopped' || run.phase === 'failed' ? ended : 'done';
}

type Task = NonNullable<Around['task']>;
const workingState = ({ record, title, status }: Task) => ({
  kind: 'importing' as const,
  title,
  status,
  progress: { fraction: progressFraction(record.progress), tone: taskStateLook(taskLook(record.state)).tone },
});
const endedPlan = ({ title, status, canRetry }: Task): RunHeroPlan => ({
  state: { kind: 'ended', title, status, canRetry },
  opens: 'done',
});
