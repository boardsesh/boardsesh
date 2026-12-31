import { AppState } from 'react-native';
import { Paths } from 'expo-file-system';
import { nowMs } from '../clock';
import { lookAtVideo } from '../share-video/look-at-video';
import { subscribeArchive } from './changes';
import {
  canRetry,
  importJob,
  intakeProblems,
  isClaimed,
  isImportBusy,
  showImport,
  tellImportComplete,
  type ImportArchive,
  type ImportJob,
  type ImportOwner,
  type ImportProblem,
  type ImportSlot,
  type Intake,
  type IntakeProblem,
} from './import-job-state';
import { bringInto } from './review-session';
import { tellSafely } from './tell-listeners';

const quietMs = 5_000;
/** How many videos that stopped moving may wait beside the ones that do move. */
const mostStuck = 2;
/** A timer that is this late stood still with the app, so the video had no fair chance either. */
const lateMs = 60_000;
/** Stays free on the phone, whatever is copied. */
export const reserve = 500 * 1024 * 1024;
/** Which start the shown job belongs to. */
let turn: symbol | null = null;
let stopRunning: (() => void) | null = null;
let runAgain: (() => void) | null = null;

const problemOf = (error: unknown): IntakeProblem => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return intakeProblems.find((known) => known === code) ?? 'unreadable';
};

/** Keeps what has landed and drops the rest. */
export function stopImport() {
  stopRunning?.();
}
export function retryImport() {
  runAgain?.();
}
/** The same, and only for the import that was started with this owner. */
export function stopOwnImport(owner: ImportOwner) {
  if (importJob()?.owner === owner) {
    stopImport();
  }
}
/** False when there is nothing to try again, or it is not theirs. */
export function retryOwnImport(owner: ImportOwner): boolean {
  const job = importJob();
  if (job?.owner !== owner || job.phase !== 'done' || !job.slots.some(canRetry)) {
    return false;
  }
  retryImport();
  return true;
}

type Following = {
  owner?: ImportOwner;
  /** Hears about every copy that came in, by its place in the intake's `items`, while the job is still running. */
  onSettled?: (index: number, video: { id: string; isRepeat: boolean }) => void;
  /** A video without a byte after this long has failed, if the intake can cancel it. Without it they may wait. */
  firstBytesMs?: number;
};

/**
 * Opens the picker and brings the videos in while the climber does something else. One at a time per phone:
 * `false` when another import is still running, or a pipeline that is not `owner`'s is at work. `dismissed` when nothing was picked.
 */
export async function startImport(
  archive: ImportArchive,
  /** `onPicked` hears how many were chosen, before any of them is here. */
  open: (wanted: () => boolean, onPicked: (count: number) => void) => Promise<Intake | null>,
  /** The session the import was opened from. */
  sessionId?: string,
  { owner, onSettled, firstBytesMs }: Following = {},
): Promise<'dismissed' | 'started' | false> {
  const job = importJob();
  if (isImportBusy() || isClaimed(owner) || !archive.current()) {
    return false;
  }
  // What still failed keeps its Try again until new videos were really chosen.
  const held = job && job.archive === archive && job.slots.some(canRetry) ? { job, turn, stopRunning, runAgain } : null;
  if (!held) {
    stopImport();
  }
  const mine = Symbol('import');
  turn = mine;
  let stopped = false;
  const wanted = () => !stopped && archive.current();
  const stop = () => {
    stopped = true;
    if (turn === mine) {
      turn = null;
      stopRunning = null;
      runAgain = null;
      showImport(null);
    }
  };
  const drop = () => {
    held?.stopRunning?.();
    stop();
  };
  const putBack = () => {
    if (!held || !wanted()) {
      return drop();
    }
    stopped = true;
    ({ turn, stopRunning, runAgain } = held);
    showImport(held.job);
  };
  stopRunning = drop;
  runAgain = null;
  const chosen: ImportJob = { owner, archive, phase: 'choosing', total: 0, landed: [], repeats: 0, slots: [] };
  showImport(chosen);
  let intake: Intake | null;
  try {
    intake = await open(wanted, (total) => {
      if (wanted() && turn === mine) {
        showImport({ ...chosen, total });
      }
    });
  } catch (error) {
    const isWanted = wanted();
    putBack();
    if (isWanted) {
      throw error;
    }
    return 'dismissed';
  }
  const { landed = [], repeats = [] } = intake?.linked ?? {};
  const isEmpty = !intake?.items.length && !landed.length && !repeats.length;
  if (!intake || isEmpty || !wanted()) {
    // Links are in from the start, so Stop comes too late for them. They stay, and still belong to the session.
    const areKept = landed.length > 0 && archive.current();
    if (areKept && sessionId && !intake?.isRecovered) {
      landed.forEach((id) => bringInto(sessionId, id));
    }
    intake?.release();
    putBack();
    return areKept ? 'started' : 'dismissed';
  }
  held?.stopRunning?.();
  bringIn(archive, intake, {
    wanted,
    isShown: () => turn === mine,
    forget: stop,
    sessionId: intake.isRecovered ? undefined : sessionId,
    owner,
    onSettled,
    firstBytesMs,
  });
  return 'started';
}

type Turn = Following & {
  wanted: () => boolean;
  /** False while the picker is open for more videos. */
  isShown: () => boolean;
  forget: () => void;
  sessionId?: string;
};

function bringIn(
  archive: ImportArchive,
  intake: Intake,
  { wanted, isShown, forget, sessionId, owner, onSettled, firstBytesMs }: Turn,
) {
  let slots: ImportSlot[] = intake.items.map((item, index) => ({
    ...item,
    index,
    state: item.problem ? 'failed' : 'waiting',
    fraction: null,
    received: null,
    slow: false,
  }));
  const { linked, copyReason } = intake;
  const landed = [...(linked?.landed ?? [])];
  const linkedCount = landed.length;
  if (sessionId) {
    landed.forEach((id) => bringInto(sessionId, id));
  }
  let repeats = linked?.repeats.length ?? 0;
  let running = 0;
  let released = false;
  // One decoder and one archive write at a time, however many files arrive side by side.
  let checking = Promise.resolve();
  const quiet = new Map<number, ReturnType<typeof setTimeout>>();
  /** On their way without a byte yet. */
  const unopened = new Map<number, ReturnType<typeof setTimeout>>();
  const stalled = new Set<number>();
  /** Files that arrived and did not land, so that trying again needs no second download. */
  const kept = new Map<number, string>();
  /** Could not be opened once. That can be the phone's fault. */
  const doubtful = new Set<number>();
  const leftBehind = new Set<number>();
  let timesAway = 0;
  const total = slots.length + landed.length + repeats;
  const copies = () => {
    const count = landed.length - linkedCount;
    return copyReason && (count || slots.length) ? { count, reason: copyReason } : undefined;
  };

  const publish = () => {
    const isRunning = running > 0 || slots.some(({ state }) => state === 'waiting');
    showImport({
      owner,
      archive,
      total,
      repeats,
      landed: [...landed],
      slots,
      copies: copies(),
      phase: isRunning ? 'importing' : 'done',
    });
  };
  const change = (index: number, patch: Partial<ImportSlot>) => {
    slots = slots.map((slot) => (slot.index === index ? { ...slot, ...patch } : slot));
  };
  const hush = (index: number) => {
    clearTimeout(quiet.get(index));
    quiet.delete(index);
  };
  const listenFor = (index: number) => {
    hush(index);
    quiet.set(
      index,
      setTimeout(() => {
        change(index, { slow: true });
        // One video on a bad connection must not hold back those that are on the phone already.
        advance();
      }, quietMs),
    );
  };
  const opened = (index: number) => {
    clearTimeout(unopened.get(index));
    unopened.delete(index);
  };
  const awaitFirstBytes = (index: number) => {
    if (firstBytesMs === undefined || !intake.cancel) {
      return;
    }
    const since = Date.now();
    const giveUp = () => {
      if (Date.now() - since > firstBytesMs + lateMs) {
        awaitFirstBytes(index);
        return;
      }
      unopened.delete(index);
      stalled.add(index);
      intake.cancel?.(index);
    };
    unopened.set(index, setTimeout(giveUp, firstBytesMs));
  };
  const stopProgress = intake.onProgress(({ index, fraction, bytes }) => {
    const slot = slots.find((item) => item.index === index);
    if (!wanted() || slot?.state !== 'loading' || (slot.fraction === fraction && slot.received === bytes)) {
      return;
    }
    if (fraction || bytes) {
      opened(index);
    }
    listenFor(index);
    change(index, { fraction, received: bytes, slow: false });
    publish();
  });
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    stopProgress();
    stopWatching();
    foreground.remove();
    [...quiet.keys()].forEach(hush);
    [...unopened.keys()].forEach(opened);
    kept.forEach((uri) => intake.discard(uri));
    kept.clear();
    intake.release();
  };
  const stop = () => {
    release();
    forget();
  };
  stopRunning = stop;

  async function file(index: number, uri: string): Promise<ImportProblem | null> {
    const awayBefore = timesAway;
    const checked = await lookAtVideo(uri, nowMs());
    if (typeof checked === 'string') {
      if (checked === 'empty') {
        return 'damaged';
      }
      // A phone that was put away gives up on a good video as well, so that failure never counts.
      if (timesAway !== awayBefore) {
        return 'unreadable';
      }
      if (doubtful.has(index)) {
        return 'damaged';
      }
      doubtful.add(index);
      return 'unreadable';
    }
    if (!wanted()) {
      return null;
    }
    const { video, filmedMs } = checked;
    const source = {
      uri,
      width: video.width,
      height: video.height,
      durationMs: video.seconds * 1000,
      recordedAt: filmedMs ?? undefined,
    };
    const known = await archive.findRecording(source);
    if (known !== null) {
      repeats += 1;
      tellSafely(() => onSettled?.(index, { id: known, isRepeat: true }));
      return null;
    }
    if (wanted()) {
      const { id } = await archive.importForReview(source);
      landed.push(id);
      if (sessionId) {
        bringInto(sessionId, id);
      }
      tellSafely(() => onSettled?.(index, { id, isRepeat: false }));
    }
    return null;
  }

  async function bring(slot: ImportSlot) {
    const { index } = slot;
    let uri = kept.get(index);
    let problem: ImportProblem | null = null;
    const awayBefore = timesAway;
    try {
      if (!uri && !intake.isCopied && Paths.availableDiskSpace < reserve + (slot.bytes ?? 0)) {
        problem = 'full';
      } else {
        if (!uri) {
          awaitFirstBytes(index);
          uri = (await intake.load(index)).uri;
          opened(index);
        }
        hush(index);
        const path = uri;
        const check = checking.then(() => (wanted() ? file(index, path) : null));
        checking = check.then(
          () => {},
          () => {},
        );
        problem = await check;
      }
    } catch (error) {
      problem = problemOf(error);
    }
    hush(index);
    opened(index);
    // It had its time, so it is not tried again only because they were away.
    const isStalled = stalled.delete(index);
    if (uri && wanted() && problem && problem !== 'damaged') {
      kept.set(index, uri);
    } else if (uri) {
      // Gone already when it landed: the archive moves the file instead of copying it.
      kept.delete(index);
      intake.discard(uri);
    }
    running -= 1;
    if (!wanted()) {
      stop();
      return;
    }
    if (problem) {
      change(index, { state: 'failed', problem, fraction: null, received: null, slow: false });
      const wasAway = AppState.currentState !== 'active' || timesAway !== awayBefore;
      if (wasAway && !isStalled && problem !== 'full' && canRetry({ state: 'failed', problem })) {
        leftBehind.add(index);
        if (AppState.currentState === 'active') {
          return catchUp();
        }
      }
    } else {
      slots = slots.filter((item) => item.index !== index);
    }
    advance();
  }

  function advance() {
    // The first video opens as soon as possible, so nothing competes with it.
    const most = landed.length || repeats ? Math.max(1, intake.parallel) : 1;
    const stuck = slots.filter(({ state, slow }) => state === 'loading' && slow).length;
    while (running - Math.min(stuck, mostStuck) < most) {
      const next = slots.find(({ state }) => state === 'waiting');
      if (!next) {
        break;
      }
      running += 1;
      change(next.index, { state: 'loading', slow: false, problem: undefined });
      listenFor(next.index);
      void bring(next);
    }
    if (!running && !slots.length) {
      release();
      const made = copies();
      // With Photos turned off they know, and they were told while it went on.
      if (!repeats && (!made || made.reason === 'access')) {
        tellImportComplete(landed.length);
        forget();
        return;
      }
    }
    publish();
  }
  const again = (only?: ReadonlySet<number>) => {
    if (released || !wanted()) {
      return;
    }
    slots = slots.map((slot) =>
      canRetry(slot) && (!only || only.has(slot.index)) ? { ...slot, state: 'waiting' } : slot,
    );
    advance();
  };
  runAgain = () => again();
  // The phone can cut a download short once the app is out of sight.
  const catchUp = () => {
    if (leftBehind.size && isShown()) {
      const missed = new Set(leftBehind);
      leftBehind.clear();
      again(missed);
    }
  };
  const foreground = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      catchUp();
    } else if (state === 'background') {
      timesAway += 1;
    }
  });
  // Another login never sees these videos, not even their number.
  const stopWatching = subscribeArchive(() => {
    if (!archive.current()) {
      stop();
    }
  });
  advance();
}
