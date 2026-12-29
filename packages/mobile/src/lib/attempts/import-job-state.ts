import { useSyncExternalStore } from 'react';
import type { Archive } from './archive';
import type { CopyReason } from './link-picked';

/** Why one video did not come through. The phone's own message can name the file, so it never gets here. */
export const intakeProblems = ['offline', 'full', 'unreadable', 'cancelled', 'lost'] as const;
export type IntakeProblem = (typeof intakeProblems)[number];
export type IntakeItem = {
  bytes?: number;
  takenMs?: number;
  durationMs?: number;
  /** Known before it is asked for, so nobody asks. */
  problem?: 'damaged';
};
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
  /** Chosen before the app was ended, and not necessarily for what is open now. */
  isRecovered?: boolean;
  /** Videos that stay in the climber's photos. They are in the library already, and `items` has the rest. */
  linked?: { landed: readonly string[]; repeats: readonly string[] };
  /** Why these are copied, for whoever expected links. */
  copyReason?: CopyReason;
  load: (index: number) => Promise<{ uri: string }>;
  onProgress: (listener: (progress: IntakeProgress) => void) => () => void;
  discard: (uri: string) => void;
  release: () => void;
};

export type ImportSlot = Omit<IntakeItem, 'problem'> & {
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
  /** Zero until the picker closed. */
  total: number;
  /** Videos in the review list, in the order they landed. */
  landed: readonly string[];
  /** Videos this archive already had. */
  repeats: number;
  /** Copied because there was no link for them. Missing when the climber asked for all of the copies. */
  copies?: { count: number; reason: CopyReason };
  /** What has not landed yet. */
  slots: readonly ImportSlot[];
};
export type ImportArchive = Pick<Archive, 'current' | 'importForReview' | 'findRecording'>;

const listeners = new Set<() => void>();
let job: ImportJob | null = null;

export function showImport(next: ImportJob | null) {
  job = next;
  listeners.forEach((listener) => listener());
}
export const subscribeImport = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const importJob = () => job;

const completeListeners = new Set<(landed: number) => void>();
/** Every video came in. The job is gone right after, as it is after Stop, so only this tells the two apart. */
export const onImportComplete = (listener: (landed: number) => void) => {
  completeListeners.add(listener);
  return () => {
    completeListeners.delete(listener);
  };
};
export const tellImportComplete = (landed: number) => completeListeners.forEach((listener) => listener(landed));

/** The import that belongs to this library, on any screen. */
export function useImportJob(archive: ImportArchive | null) {
  const current = useSyncExternalStore(subscribeImport, importJob, () => null);
  return current && current.archive === archive ? current : null;
}
export const isImporting = (current: ImportJob | null) => current !== null && current.phase !== 'done';
/** It ended without some of the videos. */
export const hasFailed = (current: ImportJob | null) => current?.phase === 'done' && current.slots.length > 0;

/** A damaged file stays that way, and a lost one only comes back through the picker. */
export const canRetry = ({ state, problem }: Pick<ImportSlot, 'state' | 'problem'>) =>
  state === 'failed' && problem !== 'damaged' && problem !== 'lost';
