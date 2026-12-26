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
/** `damaged`: the file arrived and no decoder reads it. */
export type ImportProblem = IntakeProblem | 'damaged';
export type IntakeProgress = { index: number; fraction: number | null; bytes: number | null };
/** Videos chosen in the phone's picker, handed over one file at a time. */
export type Intake = {
  items: readonly IntakeItem[];
  /** How many files the phone can prepare side by side once the first one is in. */
  parallel: number;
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
  stopImport();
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
  stopRunning = stop;
  const chosen: ImportJob = { archive, phase: 'choosing', total: 0, landed: [], repeats: 0, slots: [] };
  show(chosen);
  let intake: Intake | null;
  try {
    intake = await open(wanted);
  } catch (error) {
    const isWanted = wanted();
    stop();
    if (isWanted) {
      throw error;
    }
    return 'dismissed';
  }
  if (!intake || !intake.items.length || !wanted()) {
    intake?.release();
    stop();
    return 'dismissed';
  }
  bringIn(archive, intake, wanted, stop);
  return 'started';
}

function bringIn(archive: ImportArchive, intake: Intake, wanted: () => boolean, forget: () => void) {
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
  const leftBehind = new Set<number>();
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
    intake.release();
  };
  const stop = () => {
    release();
    forget();
  };
  stopRunning = stop;

  async function file(uri: string) {
    const checked = await lookAtVideo(uri, nowMs());
    if (typeof checked === 'string') {
      return 'damaged' as const;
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
    let uri: string | undefined;
    let problem: ImportProblem | null = null;
    try {
      if (Paths.availableDiskSpace < reserve + (slot.bytes ?? 0)) {
        problem = 'full';
      } else {
        ({ uri } = await intake.load(index));
        hush(index);
        const path = uri;
        const check = checking.then(() => (wanted() ? file(path) : null));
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
    if (uri) {
      // Gone already when it landed: the archive moves the file instead of copying it.
      intake.discard(uri);
    }
    running -= 1;
    if (!wanted()) {
      stop();
      return;
    }
    if (problem) {
      change(index, { state: 'failed', problem, fraction: null, received: null, slow: false });
      if (AppState.currentState !== 'active' && problem !== 'full' && canRetry({ state: 'failed', problem })) {
        leftBehind.add(index);
      }
      if (problem === 'full') {
        // The next one would not fit either.
        slots = slots.map((item) => (item.state === 'waiting' ? { ...item, state: 'failed', problem } : item));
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
  const foreground = AppState.addEventListener('change', (state) => {
    if (state === 'active' && leftBehind.size) {
      const missed = new Set(leftBehind);
      leftBehind.clear();
      again(missed);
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
