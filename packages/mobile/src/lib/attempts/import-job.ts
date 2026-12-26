import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { Paths } from 'expo-file-system';
import { nowMs } from '../clock';
import { lookAtVideo } from '../share-video/look-at-video';
import { subscribeArchive } from './changes';
import type { Archive } from './archive';

/** Why one video did not come through. The phone's own message can name the file, so it never gets here. */
export const intakeProblems = ['offline', 'full', 'unreadable', 'cancelled', 'lost'] as const;
export type IntakeProblem = (typeof intakeProblems)[number];
export type IntakeItem = { bytes?: number; takenMs?: number; durationMs?: number };
/** `damaged`: the file arrived, and it is empty or could not be opened twice. */
export type ImportProblem = IntakeProblem | 'damaged';
export type IntakeProgress = { index: number; fraction: number | null; bytes: number | null };
/** Videos chosen in the phone's picker, handed over one file at a time. */
export type Intake = {
  items: readonly IntakeItem[];
  /** How many files the phone can prepare side by side once the first one is in. */
  parallel: number;
  /** The files are on the phone already, so bringing them in takes no more room. */
  isCopied?: boolean;
  load: (index: number) => Promise<{ uri: string }>;
  onProgress: (listener: (progress: IntakeProgress) => void) => () => void;
  discard: (uri: string) => void;
  release: () => void;
};

export type ImportSlot = IntakeItem & {
  index: number;
  state: 'waiting' | 'loading' | 'failed';
  /** Null while the phone does not say. Never estimated. */
  fraction: number | null;
  received: number | null;
  /** Nothing moved for a while. */
  slow: boolean;
  problem?: ImportProblem;
};
export type ImportJob = {
  archive: ImportArchive;
  /** `choosing`: the picker is open. `done`: nothing is running, and there is something left to say. */
  phase: 'choosing' | 'importing' | 'done';
  total: number;
  /** Videos in the review list, in the order they landed. */
  landed: readonly string[];
  /** Videos this archive already had. */
  repeats: number;
  /** What has not landed yet. */
  slots: readonly ImportSlot[];
};
export type ImportArchive = Pick<Archive, 'current' | 'importForReview' | 'hasRecording'>;

const quietMs = 5_000;
const reserve = 500 * 1024 * 1024;
const listeners = new Set<() => void>();
let job: ImportJob | null = null;
/** Which start the shown job belongs to. */
let turn: symbol | null = null;
let stopRunning: (() => void) | null = null;
let runAgain: (() => void) | null = null;

function show(next: ImportJob | null) {
  job = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const importJob = () => job;
/** The import that belongs to this library, on any screen. */
export function useImportJob(archive: ImportArchive | null) {
  const current = useSyncExternalStore(subscribe, importJob, () => null);
  return current && current.archive === archive ? current : null;
}
export const isImporting = (current: ImportJob | null) => current !== null && current.phase !== 'done';

const problemOf = (error: unknown): IntakeProblem => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return intakeProblems.find((known) => known === code) ?? 'unreadable';
};

/** A damaged file stays that way, and a lost one only comes back through the picker. */
export const canRetry = ({ state, problem }: Pick<ImportSlot, 'state' | 'problem'>) =>
  state === 'failed' && problem !== 'damaged' && problem !== 'lost';

/** Keeps what has landed and drops the rest. */
export function stopImport() {
  stopRunning?.();
}
export function retryImport() {
  runAgain?.();
}

/**
 * Opens the picker and brings the videos in while the climber does something else. One at a time per phone:
 * `false` when another import is still running. `dismissed` when nothing was picked.
 */
export async function startImport(
  archive: ImportArchive,
  open: (wanted: () => boolean) => Promise<Intake | null>,
): Promise<'dismissed' | 'started' | false> {
  if ((isImporting(job) && job?.archive.current()) || !archive.current()) {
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
      show(null);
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
    show(held.job);
  };
  stopRunning = drop;
  runAgain = null;
  const chosen: ImportJob = { archive, phase: 'choosing', total: 0, landed: [], repeats: 0, slots: [] };
  show(chosen);
  let intake: Intake | null;
  try {
    intake = await open(wanted);
  } catch (error) {
    const isWanted = wanted();
    putBack();
    if (isWanted) {
      throw error;
    }
    return 'dismissed';
  }
  if (!intake || !intake.items.length || !wanted()) {
    intake?.release();
    putBack();
    return 'dismissed';
  }
  held?.stopRunning?.();
  bringIn(archive, intake, { wanted, isShown: () => turn === mine, forget: stop });
  return 'started';
}

type Turn = {
  wanted: () => boolean;
  /** False while the picker is open for more videos. */
  isShown: () => boolean;
  forget: () => void;
};

function bringIn(archive: ImportArchive, intake: Intake, { wanted, isShown, forget }: Turn) {
  let slots: ImportSlot[] = intake.items.map((item, index) => ({
    ...item,
    index,
    state: 'waiting',
    fraction: null,
    received: null,
    slow: false,
  }));
  const landed: string[] = [];
  let repeats = 0;
  let running = 0;
  let released = false;
  // One decoder and one archive write at a time, however many files arrive side by side.
  let checking = Promise.resolve();
  const quiet = new Map<number, ReturnType<typeof setTimeout>>();
  /** Files that arrived and did not land, so that trying again needs no second download. */
  const kept = new Map<number, string>();
  /** Could not be opened once. That can be the phone's fault. */
  const doubtful = new Set<number>();
  const leftBehind = new Set<number>();
  let timesAway = 0;
  const total = slots.length;

  const publish = () => {
    const isRunning = running > 0 || slots.some(({ state }) => state === 'waiting');
    show({ archive, total, repeats, landed: [...landed], slots, phase: isRunning ? 'importing' : 'done' });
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
        publish();
      }, quietMs),
    );
  };
  const stopProgress = intake.onProgress(({ index, fraction, bytes }) => {
    const slot = slots.find((item) => item.index === index);
    if (!wanted() || slot?.state !== 'loading' || (slot.fraction === fraction && slot.received === bytes)) {
      return;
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
    if (await archive.hasRecording(source)) {
      repeats += 1;
      return null;
    }
    if (wanted()) {
      const { id } = await archive.importForReview(source);
      landed.push(id);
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
        uri ??= (await intake.load(index)).uri;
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
      if (wasAway && problem !== 'full' && canRetry({ state: 'failed', problem })) {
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
    while (running < most) {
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
      if (!repeats) {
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
