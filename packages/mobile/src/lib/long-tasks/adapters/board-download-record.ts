import {
  hasEnded,
  movesByItself,
  type Progress,
  type TaskRecord,
  type TaskState,
  type Words,
} from '@boardsesh/long-tasks';
import type { DownloadRequest } from '../../../offline/download-lifecycle';
import type { DownloadActivity } from '../../../sync/download-activity-store';
import { DONE_WORDS, FAILED_WORDS, phaseWords, WAITING_WORDS, WIFI_WORDS } from './board-download-words';
import { taskTimes } from './task-times';

export const DOWNLOAD_KIND = 'board-download';
const ID_START = `${DOWNLOAD_KIND}:`;

/** One row per board: a download that starts again keeps its row. */
export const downloadTaskId = (scopeKey: string) => `${ID_START}${scopeKey}`;
export const scopeKeyOf = ({ id }: Pick<TaskRecord, 'id'>) => id.slice(ID_START.length);

/** What the engine and the phone say about one download that isn't over. */
export type DownloadLook = {
  request: Pick<DownloadRequest, 'state'>;
  activity: DownloadActivity | null;
  /** Another board is the one being worked on. */
  isOtherActive: boolean;
  waitsForWifi: boolean;
  isOffline: boolean;
  /** The climber is away and nothing keeps the app running for downloads: what that makes of it. */
  halt: TaskState | null;
  origin: TaskRecord['origin'];
};

export function downloadState(look: DownloadLook): TaskState {
  const { request, activity, isOtherActive, waitsForWifi, isOffline, halt, origin } = look;
  const isAtWork = activity?.status === 'active';
  // The engine finishes unpacking what it has without a connection.
  if (isOffline && !(isAtWork && activity.progress.phase === 'unpacking')) {
    return { is: 'waiting', reason: 'signal' };
  }
  if (activity?.status === 'failed') {
    // The engine tries again by itself. Nobody asked for an automatic one, so it doesn't ask for a look either.
    return origin === 'user'
      ? { is: 'failed', reason: FAILED_WORDS, isRetryable: true }
      : { is: 'waiting', reason: 'server' };
  }
  if (waitsForWifi && !isAtWork) {
    return { is: 'waiting', reason: 'wifi' };
  }
  if (halt) {
    return halt;
  }
  const isStarted = request.state === 'started' || request.state === 'resumed';
  return isAtWork || (isStarted && !isOtherActive) ? { is: 'running' } : { is: 'queued' };
}

function subtitleOf(state: TaskState, activity: DownloadActivity | null): Words | undefined {
  if (state.is === 'running') {
    return phaseWords(activity?.progress.phase ?? 'preparing');
  }
  if (state.is === 'waiting' && state.reason === 'wifi') {
    return WIFI_WORDS;
  }
  return hasEnded(state) || state.is === 'paused' ? undefined : WAITING_WORDS;
}

/** A number only where the engine has one. What it can't say, such as how many rows are left, stays unknown. */
const progressOf = (activity: DownloadActivity | null): Progress => {
  const fraction = activity?.progress.fraction ?? null;
  return fraction === null ? { type: 'unknown' } : { type: 'fraction', fraction };
};

type Row = {
  scopeKey: string;
  owner: string;
  title: Words;
  origin: TaskRecord['origin'];
  /** The system runs the app for downloads, or was asked to a moment ago. */
  isKeptRunning: boolean;
  before: TaskRecord | undefined;
  hasMoved: boolean;
  now: number;
};

export function downloadRecord(state: TaskState, activity: DownloadActivity | null, row: Row): TaskRecord {
  const { scopeKey, owner, title, origin, isKeptRunning, before, hasMoved, now } = row;
  const subtitle = subtitleOf(state, activity);
  const isKept = origin === 'user' && isKeptRunning && movesByItself(state);
  return {
    id: downloadTaskId(scopeKey),
    kind: DOWNLOAD_KIND,
    owner,
    title,
    ...(subtitle && { subtitle }),
    progress: progressOf(activity),
    state,
    tier: isKept ? { is: 'keeps-going', via: 'system-card' } : { is: 'needs-app-open' },
    origin,
    canStop: !hasEnded(state),
    canPause: false,
    // The rows, the checkpoint and a finished file stay on the phone, so turning it on again goes on from there.
    confirmStop: false,
    home: { path: '/boards/manage' },
    // The card's own message says it, right before the card goes (`background/board-download-kind.ts`).
    notifyOnDone: 'never',
    ...taskTimes(before, state, now, hasMoved),
  };
}

/** The row once the engine let go of the download. */
export function endedDownload(before: TaskRecord, isDone: boolean, now: number): TaskRecord {
  const state: TaskState = isDone ? { is: 'done', result: DONE_WORDS } : { is: 'stopped' };
  const { subtitle: _subtitle, ...rest } = before;
  return {
    ...rest,
    progress: isDone ? { type: 'fraction', fraction: 1 } : before.progress,
    state,
    tier: { is: 'needs-app-open' },
    canStop: false,
    ...taskTimes(before, state, now),
  };
}
