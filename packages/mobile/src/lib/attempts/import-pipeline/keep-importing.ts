// Keeps the app running on Android while an import copies videos, with the one notification that all work shares
// (`background-work/share-work.ts`). Copying a video into the app needs no network of ours, so it runs under the
// foreground service and not under the transfer job. Asked for when the copies start, with the app in front, and let
// go as soon as nothing works on the run any more, however it ended. The import never waits for it: without the
// service it goes on for as long as the app is open. Android only: `use-keep-importing.ts` says when this runs.

import { YOUR_VIDEOS_URL, type WorkHandle, type WorkWords } from '../../background-work/share-work';
import type { ImportJob } from '../import-job-state';
import { countOf, isWorking, type ImportRun } from './state';

export type KeepImportingIO = {
  work: Pick<WorkHandle, 'isAvailable' | 'begin' | 'update' | 'end' | 'onExpired'>;
  run: { now: () => ImportRun | null; subscribe: (listener: () => void) => () => void };
  /** The copies of whoever brings in videos now, for the part of each video that has arrived. */
  copies: { now: () => ImportJob | null; subscribe: (listener: () => void) => () => void };
  app: { isFront: () => boolean; subscribe: (listener: () => void) => () => void };
  /** Counts only. */
  words: (count: { done: number; total: number }) => WorkWords;
  /** What Android's settings call this kind of notification. */
  channel: () => string;
};

/** A sign of life well within the ten minutes of silence after which the service stops (`ServiceWatch.kt`). */
export const BEAT_MS = 60_000;
/** Nothing came further for this long: no more signs of life, so that a copy that hangs doesn't hold the service. */
export const HUNG_MS = 3 * 60_000;
/** The picker has only just closed when the copies start, and Android may not count the app as in front yet. */
export const SECOND_TRY_MS = 1_500;

/** Copies of the pipeline are moving. Not while it waits for the review to be through with its own. */
const isCopying = (run: ImportRun, job: ImportJob | null) =>
  run.phase === 'copying' && job?.phase === 'importing' && job.owner !== undefined;

/** Starts following the pipeline. Returns the way to stop, which also lets the app go. */
export function keepImporting({ work, run: runs, copies, app, words, channel }: KeepImportingIO): () => void {
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let isStopped = false;
  /** The run it was asked for. */
  let keptRun: string | null = null;
  /** That run was over before the system answered. */
  let isDropped = false;
  /** The system stopped it or said no for this run: not again until they are back in the app. */
  let heldRun: string | null = null;
  let hasTriedTwice = false;
  let secondTry: ReturnType<typeof setTimeout> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let wasFront = app.isFront();
  let shown: string | null = null;
  let mark = '';
  let movedAt = 0;

  const stopTimers = () => {
    if (secondTry !== null) {
      clearTimeout(secondTry);
      secondTry = null;
    }
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  const countsOf = ({ videos, picked }: ImportRun) => ({ done: countOf(videos, 'landed', 'repeat'), total: picked });
  const cardOf = (run: ImportRun) => {
    const counts = countsOf(run);
    const slots = isCopying(run, copies.now()) ? (copies.now()?.slots ?? []) : [];
    const arriving = slots.reduce((sum, { state, fraction }) => sum + (state === 'loading' ? (fraction ?? 0) : 0), 0);
    const fraction = counts.total ? Math.min(1, (counts.done + arriving) / counts.total) : 0;
    const progress = slots.map(({ index, state, received, fraction: part }) => [index, state, received, part]);
    return { card: { fraction, ...words(counts) }, moved: JSON.stringify([run.phase, run.progress, progress]) };
  };
  const show = (run: ImportRun, isBeat = false) => {
    const { card, moved } = cardOf(run);
    if (moved !== mark) {
      mark = moved;
      movedAt = Date.now();
    }
    const key = `${Math.floor(card.fraction * 100)}|${card.title}|${card.subtitle}`;
    if (key !== shown || (isBeat && Date.now() - movedAt < HUNG_MS)) {
      shown = key;
      work.update(card);
    }
  };

  const refused = (runId: string) => {
    heldRun = runId;
    if (!hasTriedTwice && app.isFront()) {
      hasTriedTwice = true;
      secondTry = setTimeout(() => {
        secondTry = null;
        heldRun = null;
        look();
      }, SECOND_TRY_MS);
    }
  };

  const start = (run: ImportRun) => {
    if (keptRun !== run.id) {
      hasTriedTwice = false;
    }
    stopTimers();
    phase = 'starting';
    keptRun = run.id;
    isDropped = false;
    shown = null;
    movedAt = Date.now();
    void work
      .begin({
        ...words(countsOf(run)),
        channel: channel(),
        tapUrl: YOUR_VIDEOS_URL,
        mode: 'local',
        // Not `media`: Google's kind for that is about converting videos, and this only copies them.
        localKind: 'data',
      })
      .then((isBegun) => {
        if (isStopped) {
          return;
        }
        phase = isBegun ? 'running' : 'idle';
        if (isBegun) {
          heartbeat = setInterval(() => {
            const now = runs.now();
            if (now) {
              show(now, true);
            }
          }, BEAT_MS);
        } else if (!isDropped) {
          // It stays on the card after a no, and would get the service later without anybody here knowing.
          work.end(false);
          refused(run.id);
        }
        look();
      });
  };

  function look(): void {
    if (isStopped) {
      return;
    }
    const isFront = app.isFront();
    if (isFront && !wasFront) {
      heldRun = null;
      hasTriedTwice = false;
    }
    wasFront = isFront;
    const run = runs.now();
    const isKept = run !== null && run.id === keptRun && isWorking(run.phase);
    if (phase === 'starting') {
      if (!isKept && !isDropped) {
        isDropped = true;
        work.end(false);
      }
      return;
    }
    if (phase === 'running') {
      if (isKept) {
        show(run);
        return;
      }
      phase = 'idle';
      stopTimers();
      work.end(run?.id === keptRun && run.phase !== 'failed' && run.phase !== 'stopped');
    }
    // Never from the background: Android refuses it there.
    if (run && isCopying(run, copies.now()) && isFront && heldRun !== run.id && work.isAvailable('local')) {
      start(run);
    }
  }

  const stops = [
    runs.subscribe(look),
    copies.subscribe(look),
    app.subscribe(look),
    work.onExpired(() => {
      // While it starts, `begin` answers no.
      if (phase === 'running') {
        phase = 'idle';
        stopTimers();
        heldRun = keptRun;
      }
    }),
  ];
  look();
  return () => {
    isStopped = true;
    stops.forEach((stop) => stop());
    stopTimers();
    if (phase !== 'idle') {
      work.end(false);
    }
    phase = 'idle';
  };
}
