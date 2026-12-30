import { progressFraction, taskLook, type TaskRecord } from '@boardsesh/long-tasks';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { idsToSort } from '../../lib/attempts/import-wizard/run-items';
import { importStep } from '../../lib/long-tasks/adapters/import-run-record';
import type { HomeImportProgress, HomeImportState } from '../home/jump-back-in/home-import-state';
import { taskStateLook } from '../task-progress/task-state-look';

type Said = { title: string; status: string };

/** The matches are only good to count once all of the logbook was read (`RunMatch`). */
const isMatched = ({ match }: ImportRun) => match !== null && match.isLogbookKnown && match.needLook.size > 0;

/** The videos that have a climb or were left out, out of all of them. Null with none, as an empty bar says nothing. */
function settledProgress({ videos }: ImportRun): HomeImportProgress | null {
  const settled = videos.filter(({ state, provenance }) => state === 'repeat' || provenance !== null).length;
  return settled ? { fraction: settled / videos.length, tone: 'active' } : null;
}

/** What Home says about a run that is not done. `said` are the words of its task, so Home and the import agree. */
export function runHeroState(run: ImportRun, record: TaskRecord, said: Said, canRetry: boolean): HomeImportState {
  const step = importStep(record.state);
  if (step === 'done') {
    return { kind: 'ended', ...said, canRetry };
  }
  const isWorking = step === 'working';
  const progress = {
    fraction: progressFraction(record.progress),
    tone: taskStateLook(taskLook(record.state)).tone,
  };
  const { needsLook, autoFiled } = run.filing;
  // Questions can be answered while it still checks how the videos end.
  if (needsLook > 0 && (!isWorking || isMatched(run))) {
    return {
      kind: 'look',
      count: needsLook,
      filed: autoFiled,
      status: isWorking ? said.status : null,
      progress: isWorking ? progress : settledProgress(run),
    };
  }
  return isWorking ? { kind: 'importing', ...said, progress } : { kind: 'question', title: said.title };
}

/** Whose pictures to show: the ones to look at, else what came in. */
export function heroVideoIds(run: ImportRun, kind: HomeImportState['kind']): readonly string[] {
  const toLookAt = kind === 'look' ? [...(run.match?.needLook ?? [])] : [];
  return toLookAt.length ? toLookAt : idsToSort(run);
}
