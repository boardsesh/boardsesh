import { useSyncExternalStore } from 'react';
import type { Archive } from './archive';
import type { NoLinkReason } from '../../../modules/video-intake/src/library-contract';
import type { CopyReason } from './link-picked';
import { tellListeners } from './tell-listeners';

/** Why one video did not come through. The phone's own message can name the file, so it never gets here. */
export const intakeProblems = ['offline', 'full', 'unreadable', 'cancelled', 'lost'] as const;
export type IntakeProblem = (typeof intakeProblems)[number];
export type IntakeItem = {
  bytes?: number;
  takenMs?: number;
  durationMs?: number;
  /** The phone's own id of it, for bringing it in again after a restart. Missing when its picker doesn't tell. */
  assetId?: string;
  /** Why there is no link to it. Missing when nobody tried to link it. */
  cause?: NoLinkReason;
  /** Known before it is asked for, so nobody asks. */
  problem?: 'damaged' | 'lost';
};
/** `damaged`: the file arrived, and it is empty or could not be opened twice. */
export type ImportProblem = IntakeProblem | 'damaged';
export type IntakeProgress = { index: number; fraction: number | null; bytes: number | null };
/** An opening that never answers is given up after this long without a byte. Other work must not wait for it. */
export const FIRST_BYTES_MS = 10 * 60_000;

/** Videos chosen in the phone's picker, handed over one file at a time. */
export type Intake = {
  /** The phone's name for the folder with its files, for whoever has to delete them after a restart. */
  job?: string;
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
  /** Stops one load, which then fails as `cancelled`. It can be loaded again. Only where an opening can hang. */
  cancel?: (index: number) => void;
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
/** A new one for each start, so that whoever follows their copies never takes others for theirs. */
export type ImportOwner = { readonly run: symbol };
export type ImportJob = {
  /** Missing for an import that the review started. */
  owner?: ImportOwner;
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
  tellListeners(listeners);
}
export const subscribeImport = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const importJob = () => job;

type Claim = { archive: Pick<ImportArchive, 'current'>; run: symbol };
let claim: Claim | null = null;
/** While an import pipeline brings in videos, also between its copies, nobody else does. Not while it matches or waits. */
export const claimImports = (next: Claim | null) => {
  claim = next;
};
export const isClaimed = (owner?: ImportOwner) => claim !== null && claim.archive.current() && claim.run !== owner?.run;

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
/** Whether it runs, or stopped without some of the videos. For a screen that doesn't show how far it is. */
export function useImportState(archive: ImportArchive | null): 'running' | 'stopped' | null {
  return useSyncExternalStore(
    subscribeImport,
    () => {
      const current = importJob();
      if (!current || current.archive !== archive) {
        return null;
      }
      if (isImporting(current)) {
        return 'running';
      }
      return hasFailed(current) ? 'stopped' : null;
    },
    () => null,
  );
}
export const isImporting = (current: ImportJob | null) => current !== null && current.phase !== 'done';
/** There is no room for another import. One of an account that left doesn't count. */
export const isImportBusy = () => isImporting(job) && job?.archive.current() === true;
/** It ended without some of the videos. */
export const hasFailed = (current: ImportJob | null) => current?.phase === 'done' && current.slots.length > 0;

/** A damaged file stays that way, and a lost one only comes back through the picker. */
export const canRetry = ({ state, problem }: Pick<ImportSlot, 'state' | 'problem'>) =>
  state === 'failed' && problem !== 'damaged' && problem !== 'lost';
