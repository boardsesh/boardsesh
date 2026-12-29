// Keeps the app running on Android while an import copies videos, with the one notification that all work shares
// (`background-work/share-work.ts`). Copying a video into the app needs no network of ours, so it runs under the
// foreground service and not under the transfer job. Asked for when the copies start, with the app in front, and let
// go as soon as nothing works on the run any more, however it ended. The import never waits for it: without the
// service it goes on for as long as the app is open. Android only: `use-keep-importing.ts` says when this runs.

import { YOUR_VIDEOS_URL, type WorkHandle, type WorkWords } from '../../background-work/share-work';
import { FIRST_BYTES_MS, type ImportJob } from '../import-job-state';
import { countOf, isWorking, type ImportRun } from './state';

export type KeepImportingIO = {
  work: Pick<WorkHandle, 'isAvailable' | 'begin' | 'update' | 'end' | 'onExpired'>;
  run: { now: () => ImportRun | null; subscribe: (listener: () => void) => () => void };
  copies: {
    /** The copies of this run, and of nobody else. */
    now: () => ImportJob | null;
    /** Somebody is bringing in videos, the run or the review. */
    isBusy: () => boolean;
    subscribe: (listener: () => void) => () => void;
  };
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
/** After Android took the service away or said no: how often it is asked again while videos come in, in front. */
export const ASK_AGAIN_MS = 60_000;
export const MOST_ASKED_AGAIN = 3;
/** The picker has only just closed when the copies start, and Android may not count the app as in front yet. */
export const SECOND_TRY_MS = 1_500;

/**
 * A video from the cloud can come down as a whole before the phone hands over the first byte, and says nothing
 * meanwhile. It gets longer than `HUNG_MS`, and then the import gives up on it (`import-job.ts`).
 */
const awaitsFirstBytes = (job: ImportJob | null) =>
  job?.slots.some(({ state, received, fraction }) => state === 'loading' && !received && !fraction) ?? false;

/** Starts following the pipeline. Returns the way to stop, which also lets the app go. */
export function keepImporting({ work, run: runs, copies, app, words, channel }: KeepImportingIO): () => void {
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let isStopped = false;
  /** The run it was asked for. */
  let keptRun: string | null = null;
  /** That run was over before the system answered. */
  let isDropped = false;
  /** The system stopped it or said no for this run: not again until they are back in the app, or `mayAskAgain`. */
  let heldRun: string | null = null;
  let hasTriedTwice = false;
  let askedAgain = 0;
  let askedAt = 0;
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

  const isCopying = (run: ImportRun) => run.phase === 'copying' && copies.now()?.phase === 'importing';
  /** Its copies wait until the review is through with its own. That can take as long as the climber likes. */
  const isParked = (run: ImportRun) => run.phase === 'copying' && copies.now() === null && copies.isBusy();

  const countsOf = ({ videos, picked }: ImportRun) => ({ done: countOf(videos, 'landed', 'repeat'), total: picked });
  const cardOf = (run: ImportRun) => {
    const counts = countsOf(run);
    const slots = isCopying(run) ? (copies.now()?.slots ?? []) : [];
    const arriving = slots.reduce((sum, { state, fraction }) => sum + (state === 'loading' ? (fraction ?? 0) : 0), 0);
    const fraction = counts.total ? Math.min(1, (counts.done + arriving) / counts.total) : 0;
    // Only what came in. One video after another that never opens is no sign of life.
    const progress = slots.flatMap(({ index, state, received, fraction: part }) =>
      state === 'loading' && (received || part) ? [[index, received, part]] : [],
    );
    return { card: { fraction, ...words(counts) }, moved: JSON.stringify([run.phase, run.progress, progress]) };
  };
  /** Whether anything came further since the last look. */
  const hasMoved = (moved: string) => {
    if (moved === mark) {
      return false;
    }
    mark = moved;
    movedAt = Date.now();
    return true;
  };
  const isAlive = () => Date.now() - movedAt < (awaitsFirstBytes(copies.now()) ? FIRST_BYTES_MS : HUNG_MS);
  const show = (run: ImportRun, isBeat = false) => {
    const { card, moved } = cardOf(run);
    hasMoved(moved);
    const key = `${Math.floor(card.fraction * 100)}|${card.title}|${card.subtitle}`;
    if (key !== shown || (isBeat && isAlive())) {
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

  /** Videos still come in with the app in front, so the rest of the run can be covered again. */
  const mayAskAgain = (run: ImportRun) => {
    const isFurther = hasMoved(cardOf(run).moved);
    if (!isFurther || secondTry !== null || askedAgain >= MOST_ASKED_AGAIN || Date.now() - askedAt < ASK_AGAIN_MS) {
      return false;
    }
    askedAgain += 1;
    return true;
  };

  const start = (run: ImportRun) => {
    if (keptRun !== run.id) {
      hasTriedTwice = false;
      askedAgain = 0;
    }
    stopTimers();
    phase = 'starting';
    keptRun = run.id;
    isDropped = false;
    shown = null;
    askedAt = Date.now();
    hasMoved(cardOf(run).moved);
    movedAt = askedAt;
    void work
      .begin({
        ...words(countsOf(run)),
        channel: channel(),
        tapUrl: YOUR_VIDEOS_URL,
        mode: 'local',
        // Not `media`: Google's kind for that is about converting videos, and this only copies them.
        localKind: 'data',
      })
      .catch(() => false)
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
    const isKept = run !== null && run.id === keptRun && isWorking(run.phase) && !isParked(run);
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
    if (run && isCopying(run) && isFront && work.isAvailable('local') && (heldRun !== run.id || mayAskAgain(run))) {
      start(run);
    }
  }

  const stops = [
    runs.subscribe(look),
    copies.subscribe(look),
    app.subscribe(look),
    work.onExpired((reason) => {
      if (reason === 'user') {
        // Their Stop counts until they leave the app and come back.
        askedAgain = MOST_ASKED_AGAIN;
      }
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
