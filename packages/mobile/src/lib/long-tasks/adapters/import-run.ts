// An import of the pipeline (`attempts/import-pipeline/`) as one long-running task, from the picker to the last answer.
// It speaks for its files, its downloads and its check too, so those have no rows of their own (`run-owned-work.ts`).
// The pipeline's journal brings a run back after a restart with the id it had, so the row does too, and no row is saved
// (`saved-tasks.ts`). docs/mobile/long-running-tasks.md has the states.

import { AppState, Platform } from 'react-native';
import { subscribeArchive } from '../../attempts/changes';
import { cloudDownloads } from '../../attempts/cloud-downloads';
import { endingScan, type ScanRunStatus } from '../../attempts/ending-scan-engine';
import { canRetry, importJob, subscribeImport } from '../../attempts/import-job-state';
import { importTier, subscribeImportTier } from '../../attempts/import-pipeline/import-tier';
import { importPipeline } from '../../attempts/import-pipeline/pipeline';
import { idsOf, type ImportRun } from '../../attempts/import-pipeline/state';
import { currentArchive } from '../../attempts/use-archive';
import { scanWork } from '../../background-work/shared-work';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { isAtWork } from './import-run-phases';
import { importRunFacts, importStep, runMark } from './import-run-record';
import { oneRow } from './one-row';
import { openImported } from './open-imported';
import { publishRun } from './run-owned-work';
import { partsInTheAir, progressMark } from './video-import';

/** Files tell about themselves several times a second. */
const LOOK_EVERY_MS = 250;

type Subscribe = (listener: () => void) => () => void;
/** The videos on their way: their parts together, and a mark that changes when one of them got further. */
type Files = { inTheAir: number; mark: string };

export type ImportRunIO = {
  tasks: LongTasks;
  run: () => ImportRun | null;
  subscribe: Subscribe;
  /** Whose library the run brings videos into. */
  owner: () => string | null;
  phases: readonly string[];
  files: (run: ImportRun) => Files;
  /** They tell often, and what they say can wait a moment. */
  subscribeFiles: Subscribe;
  scan: () => ScanRunStatus | null;
  isKeptRunning: () => boolean;
  importTier: typeof importTier;
  /** The check, its card, the import service or the app going away and coming back. */
  subscribeAround: Subscribe;
  /** As the copies have it: also behind Control Centre or a question of the system. */
  isAway: () => boolean;
  /** Something of this run can still be tried again. */
  canRetry: (run: ImportRun) => boolean;
  actions: {
    stop: () => void;
    retry: () => void;
    resumeCheck: () => void;
    open: (row: ReturnType<typeof importRunFacts>) => void;
  };
  now: () => number;
};

const all =
  (...leaves: (() => void)[]) =>
  () =>
    leaves.forEach((leave) => leave());

/** The copies of the run, and what it gets from iCloud. */
function filesOf({ phase, videos }: ImportRun): Files {
  const job = importJob();
  if (phase === 'copying' && job?.owner) {
    return { inTheAir: partsInTheAir(job), mark: progressMark(job) };
  }
  const archive = currentArchive();
  if (phase !== 'fetching-cloud' || !archive) {
    return { inTheAir: 0, mark: '' };
  }
  const { items } = cloudDownloads(archive).queue.current();
  const fractions = idsOf(videos, 'landed').map((id) => {
    const item = items.get(id);
    return item?.state === 'fetching' ? item.fraction : null;
  });
  return {
    inTheAir: fractions.reduce<number>((sum, fraction) => sum + (fraction ?? 0), 0),
    mark: JSON.stringify(fractions),
  };
}

/** The iCloud queue goes with its account. */
function subscribeCloud(listener: () => void) {
  let followed = currentArchive();
  const listen = () => (followed ? cloudDownloads(followed).queue.subscribe(listener) : () => {});
  let leaveQueue = listen();
  const leaveArchive = subscribeArchive(() => {
    const archive = currentArchive();
    if (archive !== followed) {
      leaveQueue();
      followed = archive;
      leaveQueue = listen();
    }
  });
  return () => {
    leaveArchive();
    leaveQueue();
  };
}

const theApp = (): ImportRunIO => ({
  tasks: longTasks,
  run: importPipeline.snapshot,
  subscribe: importPipeline.subscribe,
  owner: () => currentArchive()?.owner ?? null,
  phases: importPipeline.phases,
  files: filesOf,
  subscribeFiles: (listener) => all(subscribeImport(listener), subscribeCloud(listener)),
  scan: () => endingScan.state().run?.status ?? null,
  isKeptRunning: () => Platform.OS === 'ios' && (scanWork.isOnCard() || scanWork.isBeginning()),
  importTier,
  subscribeAround: (listener) => {
    const app = AppState.addEventListener('change', listener);
    return all(endingScan.subscribe(listener), scanWork.onCardChange(listener), subscribeImportTier(listener), () =>
      app.remove(),
    );
  },
  isAway: () => AppState.currentState !== 'active',
  canRetry: ({ videos }) => {
    const job = importJob();
    const isLeft = job?.owner !== undefined && job.phase === 'done' && job.slots.some(canRetry);
    return isLeft && videos.some(({ state, problem }) => state === 'failed' && problem !== 'damaged');
  },
  actions: {
    stop: importPipeline.stop,
    retry: () => void importPipeline.resume(),
    resumeCheck: () => void endingScan.start('import'),
    open: ({ state }) => void openImported(importStep(state)),
  },
  now: Date.now,
});

/** Copies that broke off while the app was away come again by themselves. A full phone stays full. */
const comesAgain = ({ phase, videos }: ImportRun) =>
  (phase === 'failed' || phase === 'needs-look') &&
  videos.some(({ state, problem }) => state === 'failed' && problem !== 'full' && problem !== 'damaged');

export function connectImportRun(io: ImportRunIO = theApp()): () => void {
  const { tasks, actions } = io;
  const row = oneRow(tasks, io.now);
  let shown: ImportRun | null = null;
  let clearedId: string | null = null;
  /** It ended while the app was away. */
  let endedAway = false;
  let lookedAt = 0;
  let nextLook: ReturnType<typeof setTimeout> | null = null;

  const actionsOf = (facts: ReturnType<typeof importRunFacts>, runId: string, isRetryable: boolean): RowActions => {
    const { state } = facts;
    const open = () => actions.open(facts);
    // The pipeline has nothing to forget: a run that is over has no row after a restart, and what it still reads of its
    // videos moves it nowhere (`readOwed`). Only new work brings the row back.
    const clear = () => {
      clearedId = runId;
      row.drop();
    };
    const retry = isRetryable ? { retry: actions.retry } : {};
    if (state.is === 'failed') {
      return { ...retry, clear, open };
    }
    if (!facts.canStop) {
      return { clear, open };
    }
    if (state.is === 'paused' && state.by === 'user') {
      return { resume: actions.resumeCheck, stop: actions.stop, open };
    }
    // Copies that wait for the app come again by themselves.
    return state.is === 'waiting' && state.reason !== 'app-open'
      ? { ...retry, stop: actions.stop, open }
      : { stop: actions.stop, open };
  };

  const cancelNextLook = () => {
    if (nextLook !== null) {
      clearTimeout(nextLook);
      nextLook = null;
    }
  };

  const look = () => {
    cancelNextLook();
    lookedAt = io.now();
    const run = io.run();
    if (run && !run.picked) {
      // The picker is open. The import from before comes back when nothing is chosen there.
      return;
    }
    publishRun(run);
    const owner = io.owner();
    if (!run || owner === null) {
      shown = null;
      row.drop();
      return;
    }
    const isNew = shown?.id !== run.id;
    if (isAtWork(run)) {
      endedAway = false;
      clearedId = null;
    } else {
      endedAway = io.isAway() && (endedAway || (shown !== null && isAtWork(shown)));
    }
    shown = run;
    if (clearedId === run.id) {
      return;
    }
    const isRetryable = io.canRetry(run);
    const files = io.files(run);
    const facts = importRunFacts(run, {
      phases: io.phases,
      inTheAir: files.inTheAir,
      scan: io.scan(),
      isKeptRunning: io.isKeptRunning(),
      importTier: io.importTier(),
      isAway: io.isAway(),
      canRetry: isRetryable,
      goesOnLater: endedAway && isRetryable && comesAgain(run),
      progressBefore: isNew ? undefined : row.record()?.progress,
    });
    row.tell({ ...facts, owner }, runMark(run, files.mark), actionsOf(facts, run.id, isRetryable));
  };

  const hearFiles = () => {
    if (!shown) {
      return;
    }
    const wait = LOOK_EVERY_MS - (io.now() - lookedAt);
    if (wait <= 0) {
      look();
    } else {
      // A clock set back would make this long.
      nextLook ??= setTimeout(look, Math.min(wait, LOOK_EVERY_MS));
    }
  };
  look();
  return all(
    row.leave,
    cancelNextLook,
    io.subscribe(look),
    io.subscribeFiles(hearFiles),
    io.subscribeAround(look),
    tasks.subscribeOwner(look),
    () => publishRun(null),
  );
}
